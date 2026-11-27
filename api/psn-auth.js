export const config = { runtime: 'edge' };

const CLIENT_ID = 'ba495a24-818c-472b-b12d-ff231c1b5745';
const CLIENT_SECRET = 'mvaiZkRsAsI1IBkY';
const REDIRECT_URI = 'https://remoteplay.dl.playstation.net/remoteplay/redirect';
const TOKEN_URL = 'https://auth.api.sonyentertainmentnetwork.com/2.0/oauth/token';

function extractOAuthCode(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const code = parsed.searchParams.get('code');
    if (code) return code.trim();
  } catch {
    // Not a full URL; check query pattern
  }
  const match = trimmed.match(/(?:^|[?&])code=([^&\s]+)/i);
  if (match && match[1]) {
    return decodeURIComponent(match[1]).trim();
  }
  return null;
}

function userIdToLittleEndianBase64(userIdStr) {
  const idBigInt = BigInt(userIdStr);
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setBigUint64(0, idBigInt, true); // little-endian 64-bit unsigned int (Chiaki format)
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < 8; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export default async function handler(req) {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const { redirectUrlOrCode } = await req.json();
    const code = extractOAuthCode(redirectUrlOrCode);
    if (!code) {
      return new Response(
        JSON.stringify({ error: 'ไม่พบค่า code= ในลิงก์ที่วาง กรุณาก็อปลิงก์ทั้งแถบหลังล็อกอิน Sony มาวางครับ' }),
        { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    const basicAuth = `Basic ${btoa(`${CLIENT_ID}:${CLIENT_SECRET}`)}`;

    // Step 1: Exchange OAuth authorization_code for Sony access_token
    const form = new URLSearchParams();
    form.set('grant_type', 'authorization_code');
    form.set('code', code);
    form.set('redirect_uri', REDIRECT_URI);

    const tokenRes = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: basicAuth,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: form.toString()
    });

    const tokenBody = await tokenRes.text();
    if (!tokenRes.ok) {
      return new Response(
        JSON.stringify({ error: `Sony Token Error (${tokenRes.status}): โค้ดอาจหมดอายุแล้ว กรุณาล็อกอินใหม่ (${tokenBody.slice(0, 160)})` }),
        { status: 502, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    const tokenJson = JSON.parse(tokenBody);
    const accessToken = String(tokenJson.access_token || '').trim();
    if (!accessToken) {
      return new Response(JSON.stringify({ error: 'ไม่พบ access_token จาก Sony' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    // Step 2: Fetch Sony account user_id using access_token
    const infoRes = await fetch(`${TOKEN_URL}/${encodeURIComponent(accessToken)}`, {
      method: 'GET',
      headers: { Authorization: basicAuth }
    });
    const infoBody = await infoRes.text();
    if (!infoRes.ok) {
      return new Response(
        JSON.stringify({ error: `Sony Account Info Error (${infoRes.status}): ${infoBody.slice(0, 160)}` }),
        { status: 502, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    const infoJson = JSON.parse(infoBody);
    const userIdStr = String(infoJson.user_id || '').trim();
    if (!userIdStr || !/^\d+$/.test(userIdStr)) {
      return new Response(JSON.stringify({ error: 'ไม่พบ user_id จากบัญชี PSN นี้' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    const accountIdBase64 = userIdToLittleEndianBase64(userIdStr);
    const onlineId = String(infoJson.online_id || '').trim();

    return new Response(
      JSON.stringify({ accountIdBase64, onlineId, userId: userIdStr }),
      { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}
