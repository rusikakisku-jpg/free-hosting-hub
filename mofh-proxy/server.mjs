// MOFH API proxy — run this on a server with a FIXED public IP (VPS).
// MyOwnFreeHost only accepts API calls from whitelisted IPs, and Cloudflare Workers
// do not have a fixed IP, so the Worker calls this proxy and the proxy calls MOFH.
//
// Usage:  PROXY_SECRET=<long-random-text> PORT=8787 node server.mjs
// No dependencies (Node.js 18+).

import http from 'node:http';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1'; // put Caddy/Nginx (HTTPS) in front of it
const SECRET = String(process.env.PROXY_SECRET || '');
const UPSTREAM = process.env.MOFH_UPSTREAM || 'https://panel.myownfreehost.net'; // override only for testing
const ALLOWED_PATHS = new Set([
  '/xml-api/createacct.php',
  '/xml-api/suspendacct.php',
  '/xml-api/unsuspendacct.php',
  '/xml-api/passwd.php',
  '/xml-api/checkavailable.php',
  '/xml-api/getcname.php',
  '/json-api/getuserdomains.php',
  '/json-api/getdomainuser.php',
  '/json-api/listpkgs.php',
]);

if (SECRET.length < 24) {
  console.error('Set PROXY_SECRET to a random value of at least 24 characters.');
  process.exit(1);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

const server = http.createServer(async (req, res) => {
  const send = (status, text) => {
    res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(text);
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/health') return send(200, 'ok');
    if (!safeEqual(req.headers['x-proxy-secret'] || '', SECRET)) return send(403, 'Forbidden');
    if (!ALLOWED_PATHS.has(url.pathname)) return send(404, 'Not found');
    if (req.method !== 'GET' && req.method !== 'POST') return send(405, 'Method not allowed');

    let body;
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 64 * 1024) return send(413, 'Too large');
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks).toString('utf8');
    }

    const headers = { 'user-agent': 'FreeHostingHub-Proxy/1.0' };
    if (req.headers.authorization) headers.authorization = req.headers.authorization;
    if (req.method === 'POST') headers['content-type'] = 'application/x-www-form-urlencoded';

    const upstream = await fetch(`${UPSTREAM}${url.pathname}${url.search}`, {
      method: req.method,
      headers,
      body,
      signal: AbortSignal.timeout(60_000),
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'text/plain' });
    res.end(text);
  } catch (err) {
    send(502, `Proxy error: ${err?.message || err}`);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`MOFH proxy listening on http://${HOST}:${PORT}`);
});
