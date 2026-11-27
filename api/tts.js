export const config = { runtime: 'edge' };

const GEMINI_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
const SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
];

function base64ToBytes(b64) {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function ensureWavContainer(rawBytes, mimeType) {
  // Already starts with "RIFF"
  if (rawBytes.length >= 4 && rawBytes[0] === 0x52 && rawBytes[1] === 0x49 && rawBytes[2] === 0x46 && rawBytes[3] === 0x46) {
    return rawBytes;
  }

  let sampleRate = 24000;
  const rateMatch = String(mimeType || '').match(/rate=(\d+)/i);
  if (rateMatch) {
    const parsed = parseInt(rateMatch[1], 10);
    if (parsed >= 8000 && parsed <= 96000) sampleRate = parsed;
  }

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = rawBytes.length;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const out = new Uint8Array(buffer);
  out.set(rawBytes, 44);
  return out;
}

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  try {
    const { engine, text, apiKey, voiceId } = await req.json();
    const cleaned = String(text || '').trim();
    const key = String(apiKey || '').trim();
    if (!cleaned || !key) {
      return new Response(JSON.stringify({ error: 'Missing text or API key' }), { status: 400 });
    }

    if (engine === 'elevenlabs') {
      const vid = String(voiceId || '21m00Tcm4TlvDq8ikWAM').trim();
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}?output_format=mp3_22050_32&optimize_streaming_latency=4`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          'Accept': 'audio/mpeg'
        },
        body: JSON.stringify({
          text: cleaned,
          model_id: 'eleven_flash_v2_5',
          voice_settings: {
            stability: 0.45,
            similarity_boost: 0.75,
            style: 0.2,
            use_speaker_boost: true
          }
        })
      });

      if (!res.ok) {
        const body = await res.text();
        return new Response(JSON.stringify({ error: `ElevenLabs (${res.status}): ${body.slice(0, 200)}` }), {
          status: res.status,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const audioBuf = await res.arrayBuffer();
      return new Response(audioBuf, {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'no-store'
        }
      });
    }

    if (engine === 'gemini') {
      const voiceName = String(voiceId || 'Fenrir').trim();
      let lastErr = 'Gemini TTS failed';

      for (const model of GEMINI_TTS_MODELS) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              role: 'user',
              parts: [{ text: `พากย์ประโยคภาษาไทยต่อไปนี้ด้วยน้ำเสียงธรรมชาติ กระชับ ไม่ต้องเกริ่นนำ: ${cleaned}` }]
            }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName }
                }
              }
            },
            safetySettings: SAFETY_SETTINGS
          })
        });

        if (!res.ok) {
          lastErr = `Gemini TTS (${res.status} / ${model}): ${(await res.text()).slice(0, 200)}`;
          continue;
        }

        const json = await res.json();
        const parts = json?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) {
          if (p?.inlineData?.data) {
            const raw = base64ToBytes(p.inlineData.data);
            const wav = ensureWavContainer(raw, p.inlineData.mimeType || '');
            return new Response(wav, {
              status: 200,
              headers: {
                'Content-Type': 'audio/wav',
                'Cache-Control': 'no-store'
              }
            });
          }
        }
      }

      return new Response(JSON.stringify({ error: lastErr }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({ error: 'Unsupported TTS engine' }), { status: 400 });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
