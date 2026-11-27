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
  if (!m || m === 'gemini-2.5-flash' || m === 'gemini-2.0-flash' || m === 'gemini-3.8-flash-lite' || m === 'gemini-2.5-flash-lite') {
    return 'gemini-3.1-flash-lite';
  }
  return m;
}

async function callGemini({ apiKey, model, systemPrompt, userPrompt, useFastThinking }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const generationConfig = {
    temperature: 0.4,
    maxOutputTokens: 1024
  };
  if (useFastThinking && model.startsWith('gemini-3.8')) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      safetySettings: SAFETY_SETTINGS,
      generationConfig
    })
  });

  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`Gemini (${res.status} / ${model}): ${body.slice(0, 260)}`);
    err.status = res.status;
    throw err;
  }

  const json = await res.json();
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const translated = parts
    .filter((p) => p && p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim()
    .replace(/^"+|"+$/g, '')
    .trim();

  if (!translated) {
    throw new Error('Gemini ไม่ได้ส่งคำแปลกลับมา');
  }
  return translated;
}

async function freeFallback(text) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=th&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) return null;
  const outer = await res.json();
  const sentences = Array.isArray(outer) && Array.isArray(outer[0]) ? outer[0] : [];
  let out = '';
  for (const seg of sentences) {
    if (Array.isArray(seg) && typeof seg[0] === 'string') out += seg[0];
  }
  return out.trim() || null;
}

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  try {
    const { text, apiKey, model, systemPrompt, history } = await req.json();
    const cleaned = String(text || '').trim();
    const key = String(apiKey || '').trim();

    if (!cleaned) {
      return new Response(JSON.stringify({ th: '', engine: 'empty' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const normalizedModel = normalizeModel(model);
    if (!key || normalizedModel === 'instant_free') {
      const fast = await freeFallback(cleaned);
      return new Response(JSON.stringify({
        th: fast || cleaned,
        engine: !key ? 'แปลด่วนฟรี (ยังไม่ได้ใส่ Gemini Key)' : 'แปลด่วนฟรี (~0.2 วิ)'
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    const modelsToTry = [normalizedModel];
    for (const fb of FALLBACK_MODELS) {
      if (!modelsToTry.includes(fb)) modelsToTry.push(fb);
    }

    let userPrompt = cleaned;
    if (Array.isArray(history) && history.length > 0) {
      const histText = history.slice(-2).map((h) => `${h.en} -> ${h.th}`).join('\n');
      userPrompt = `ก่อนหน้า:\n${histText}\n\n${cleaned}`;
    }

    let primaryError = null;
    let sawRateLimit = false;

    for (let i = 0; i < modelsToTry.length; i++) {
      const candidate = modelsToTry[i];
      try {
        const th = await callGemini({
          apiKey: key,
          model: candidate,
          systemPrompt: systemPrompt || 'แปลซับไตเติลเกมนี้เป็นภาษาไทยแนวภาษาพูด กระชับ ตรงอารมณ์ ตอบกลับมาเฉพาะคำแปลภาษาไทย',
          userPrompt,
          useFastThinking: true
        });
        return new Response(JSON.stringify({ th, engine: candidate }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
      } catch (err) {
        if (i === 0) primaryError = err;
        if (err.status === 429) {
          sawRateLimit = true;
          continue;
        }
        if (err.status === 400) {
          try {
            const retry = await callGemini({
              apiKey: key,
              model: candidate,
              systemPrompt: systemPrompt || 'แปลซับไตเติลเกมนี้เป็นภาษาไทยแนวภาษาพูด กระชับ ตรงอารมณ์ ตอบกลับมาเฉพาะคำแปลภาษาไทย',
              userPrompt,
              useFastThinking: false
            });
            return new Response(JSON.stringify({ th: retry, engine: candidate }), {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8' }
            });
          } catch (retryErr) {
            if (i === 0) primaryError = retryErr;
          }
        }
        if (err.status === 404) continue;
      }
    }

    if (sawRateLimit) {
      const fb = await freeFallback(cleaned);
      if (fb) {
        return new Response(JSON.stringify({ th: fb, engine: 'แปลฟรีสำรอง (โควต้า Gemini เต็ม)' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
      }
    }

    return new Response(JSON.stringify({ error: String(primaryError?.message || 'Gemini translate failed') }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}
