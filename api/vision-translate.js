export const config = { runtime: 'edge' };

const FALLBACK_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.8-flash'];

const SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' }
];

function normalizeModel(raw) {
  const m = String(raw || '').trim();
  if (!m || m === 'instant_free' || m === 'gemini-2.5-flash' || m === 'gemini-2.0-flash' || m === 'gemini-3.8-flash-lite' || m === 'gemini-2.5-flash-lite') {
    return 'gemini-3.1-flash-lite';
  }
  return m;
}

function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const obj = JSON.parse(cleaned);
    return {
      en: String(obj.en || '').trim(),
      th: String(obj.th || '').trim()
    };
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const obj = JSON.parse(match[0]);
        return {
          en: String(obj.en || '').trim(),
          th: String(obj.th || '').trim()
        };
      } catch {
        // fall through
      }
    }
    return { en: '', th: '' };
  }
}

async function callGeminiVision({ apiKey, model, systemPrompt, userInstruction, imageBase64, mimeType, useFastThinking }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const generationConfig = {
    temperature: 0.25,
    maxOutputTokens: 1024,
    responseMimeType: 'application/json'
  };
  if (useFastThinking && model.startsWith('gemini-3.8')) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [
        {
          role: 'user',
          parts: [
            { text: userInstruction },
            {
              inlineData: {
                mimeType: mimeType || 'image/jpeg',
                data: imageBase64
              }
            }
          ]
        }
      ],
      safetySettings: SAFETY_SETTINGS,
      generationConfig
    })
  });

  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`Gemini Vision (${res.status} / ${model}): ${body.slice(0, 260)}`);
    err.status = res.status;
    throw err;
  }

  const json = await res.json();
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const rawText = parts
    .filter((p) => p && p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();

  return parseJsonResponse(rawText);
}

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  try {
    const { imageBase64, mimeType, apiKey, model, systemPrompt, history } = await req.json();
    const key = String(apiKey || '').trim();
    if (!key) {
      return new Response(JSON.stringify({ error: 'ยังไม่ได้ตั้งค่า Gemini API Key' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }
    if (!imageBase64) {
      return new Response(JSON.stringify({ en: '', th: '', engine: 'empty' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const normalizedModel = normalizeModel(model);
    const modelsToTry = [normalizedModel];
    for (const fb of FALLBACK_MODELS) {
      if (!modelsToTry.includes(fb)) modelsToTry.push(fb);
    }

    let histBlock = '';
    if (Array.isArray(history) && history.length > 0) {
      histBlock = '\nบริบทประโยคก่อนหน้า:\n' + history.slice(-2).map((h) => `${h.en} -> ${h.th}`).join('\n');
    }

    const visionSystem = `${systemPrompt || ''}\n\nงานเพิ่มเติม (OCR + แปลในรอบเดียว):
- อ่านเฉพาะซับไตเติลบทพูดภาษาอังกฤษในภาพหน้าจอเกม (ไม่เอาปุ่มกด HUD, เลข FPS, ชื่อเมนู PlayStation หรือข้อความไทย)
- ตอบกลับเป็น JSON เท่านั้นในรูปแบบ: {"en":"ข้อความอังกฤษที่อ่านได้","th":"คำแปลภาษาไทยสไตล์เกมนี้"}
- ถ้าในภาพไม่มีซับไตเติลภาษาอังกฤษหรือภาพเบลอจนอ่านไม่รู้เรื่อง ให้ตอบ: {"en":"","th":""}`;

    const userInstruction = `อ่านซับไตเติลภาษาอังกฤษในภาพนี้แล้วแปลเป็นไทยทันที ตอบเป็น JSON {"en":"...","th":"..."} เท่านั้น${histBlock}`;

    let primaryError = null;
    for (let i = 0; i < modelsToTry.length; i++) {
      const candidate = modelsToTry[i];
      try {
        const parsed = await callGeminiVision({
          apiKey: key,
          model: candidate,
          systemPrompt: visionSystem,
          userInstruction,
          imageBase64,
          mimeType,
          useFastThinking: true
        });
        return new Response(JSON.stringify({
          en: parsed.en,
          th: parsed.th,
          engine: `${candidate} (Vision 1-Shot)`
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
      } catch (err) {
        if (i === 0) primaryError = err;
        if (err.status === 400) {
          try {
            const retry = await callGeminiVision({
              apiKey: key,
              model: candidate,
              systemPrompt: visionSystem,
              userInstruction,
              imageBase64,
              mimeType,
              useFastThinking: false
            });
            return new Response(JSON.stringify({
              en: retry.en,
              th: retry.th,
              engine: `${candidate} (Vision 1-Shot)`
            }), {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
          } catch (retryErr) {
            if (i === 0) primaryError = retryErr;
          }
        }
        if (err.status === 429 || err.status === 404) continue;
      }
    }

    return new Response(JSON.stringify({
      error: String(primaryError?.message || 'Gemini Vision failed'),
      rateLimited: primaryError?.status === 429
    }), {
      status: primaryError?.status === 429 ? 429 : 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}
