export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const { text } = await req.json();
    const cleaned = String(text || '').trim();
    if (!cleaned) {
      return new Response(JSON.stringify({ th: '' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=th&dt=t&q=${encodeURIComponent(cleaned)}`;
    const upstream = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });

    if (!upstream.ok) {
      return new Response(JSON.stringify({ error: `Upstream HTTP ${upstream.status}` }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const outer = await upstream.json();
    const sentences = Array.isArray(outer) && Array.isArray(outer[0]) ? outer[0] : [];
    let result = '';
    for (const seg of sentences) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        result += seg[0];
      }
    }

    return new Response(JSON.stringify({ th: result.trim() || cleaned }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
