export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  try {
    const { url } = await req.json();
    const trimmed = String(url || '').trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      return new Response(JSON.stringify({ error: 'URL ต้องขึ้นต้นด้วย http:// หรือ https://' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const upstream = await fetch(trimmed);
    if (!upstream.ok) {
      return new Response(JSON.stringify({ error: `ดาวน์โหลดไม่สำเร็จ (HTTP ${upstream.status})` }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const json = await upstream.json();
    return new Response(JSON.stringify(json), {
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
