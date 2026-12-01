/**
 * Cloudflare Workers Assets Edge Router & Admin Auth API
 * - Serves Admin Console strictly at https://setup.freehostinghub.com/
 * - Blocks /admin paths with 404 on ALL domains (including setup.freehostinghub.com)
 * - Verifies Admin credentials via Cloudflare env.ADMIN_EMAIL & env.ADMIN_PASSWORD
 *   with HMAC-SHA256 HttpOnly session cookies.
 */
const ADMIN_HOST = 'setup.freehostinghub.com';
const COOKIE_NAME = 'fhh_admin_token';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function safeEqual(a, b) {
  const digestA = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(a)));
  const digestB = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(b)));
  let diff = 0;
  for (let i = 0; i < digestA.length; i += 1) {
    diff |= digestA[i] ^ digestB[i];
  }
  return diff === 0;
}

async function getSigningKey(env) {
  const secretSeed = `${env.ADMIN_SESSION_SECRET || ''}:${env.ADMIN_EMAIL || ''}:${env.ADMIN_PASSWORD || ''}`;
  const rawHash = await crypto.subtle.digest('SHA-256', encoder.encode(secretSeed));
  return crypto.subtle.importKey('raw', rawHash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signSessionToken(payload, env) {
  const key = await getSigningKey(env);
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64)));
  return `${payloadB64}.${toBase64Url(sig)}`;
}

async function verifySessionToken(token, env) {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  try {
    const key = await getSigningKey(env);
    const sigBytes = fromBase64Url(parts[1]);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(parts[0]));
    if (!valid) return null;
    const payload = JSON.parse(decoder.decode(fromBase64Url(parts[0])));
    const expectedEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
    if (!payload || !payload.exp || payload.exp <= Date.now()) return null;
    if (String(payload.email || '').toLowerCase() !== expectedEmail) return null;
    return payload;
  } catch {
    return null;
  }
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  const pairs = header.split(';');
  for (const part of pairs) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      ...extraHeaders,
    },
  });
}

async function handleAdminApi(request, env, url) {
  const configuredEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  const configuredPassword = String(env.ADMIN_PASSWORD || '');
  const isConfigured = Boolean(configuredEmail && configuredPassword);
  const secureFlag = url.protocol === 'https:' ? ' Secure;' : '';

  if (url.pathname === '/api/admin/session' && request.method === 'GET') {
    if (!isConfigured) {
      return jsonResponse({ authenticated: false, configured: false });
    }
    const token = readCookie(request, COOKIE_NAME);
    const payload = await verifySessionToken(token, env);
    if (!payload) {
      return jsonResponse({ authenticated: false, configured: true });
    }
    return jsonResponse({
      authenticated: true,
      configured: true,
      admin: { email: payload.email, name: payload.name || 'Super Admin' },
    });
  }

  if (url.pathname === '/api/admin/login' && request.method === 'POST') {
    if (!isConfigured) {
      return jsonResponse(
        {
          ok: false,
          configured: false,
          error: 'Cloudflare Variables & Secrets (ADMIN_EMAIL / ADMIN_PASSWORD) are not configured yet.',
        },
        503,
      );
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid request payload.' }, 400);
    }

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const remember = Boolean(body.remember);

    const [emailOk, passOk] = await Promise.all([
      safeEqual(email, configuredEmail),
      safeEqual(password, configuredPassword),
    ]);

    if (!emailOk || !passOk) {
      return jsonResponse({ ok: false, error: 'Invalid administrator email or password.' }, 401);
    }

    const adminName = configuredEmail.split('@')[0] === 'admin' ? 'Super Admin' : configuredEmail.split('@')[0];
    const ttlMs = remember ? 7 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
    const token = await signSessionToken(
      { email: configuredEmail, name: adminName, exp: Date.now() + ttlMs },
      env,
    );
    const maxAgeAttr = remember ? ` Max-Age=${7 * 24 * 60 * 60};` : '';
    const cookieValue = `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly;${secureFlag} SameSite=Lax;${maxAgeAttr}`;

    return jsonResponse(
      { ok: true, admin: { email: configuredEmail, name: adminName } },
      200,
      { 'set-cookie': cookieValue },
    );
  }

  if (url.pathname === '/api/admin/logout' && request.method === 'POST') {
    const expiredCookie = `${COOKIE_NAME}=; Path=/; HttpOnly;${secureFlag} SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    return jsonResponse({ ok: true }, 200, { 'set-cookie': expiredCookie });
  }

  return jsonResponse({ ok: false, error: 'Not found' }, 404);
}

const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const isAdminPath =
      url.pathname === '/admin' ||
      url.pathname.startsWith('/admin/') ||
      url.pathname === '/admin.txt';

    // Block direct /admin access on ALL domains, including setup.freehostinghub.com
    if (isAdminPath) {
      const notFoundUrl = new URL('/404.html', url.origin);
      const notFoundRes = await env.ASSETS.fetch(new Request(notFoundUrl.toString(), request));
      return new Response(notFoundRes.body, {
        status: 404,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }

    if (url.pathname.startsWith('/api/admin/')) {
      if (host !== ADMIN_HOST) {
        return jsonResponse({ ok: false, error: 'Not found' }, 404);
      }
      return handleAdminApi(request, env, url);
    }

    if (host === ADMIN_HOST) {
      const isStaticAsset =
        url.pathname.startsWith('/_next/') ||
        url.pathname.startsWith('/tinymce/') ||
        /\.[a-zA-Z0-9]+$/.test(url.pathname);

      if (isStaticAsset) {
        return env.ASSETS.fetch(request);
      }

      if (url.pathname === '/' || url.pathname === '') {
        const adminUrl = new URL('/admin/', url.origin);
        const adminResponse = await env.ASSETS.fetch(new Request(adminUrl.toString(), request));
        const res = new Response(adminResponse.body, adminResponse);
        res.headers.set('X-Robots-Tag', 'noindex, nofollow');
        return res;
      }

      const assetResponse = await env.ASSETS.fetch(request);
      const res = new Response(assetResponse.body, assetResponse);
      res.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return res;
    }

    return env.ASSETS.fetch(request);
  },
};

export default worker;
