/**
 * Cloudflare Workers Assets Edge Router
 * Strictly restricts the Admin Console (/admin/) to https://setup.freehostinghub.com/
 * and returns 404 for /admin paths on all other domains.
 */
const ADMIN_HOST = 'setup.freehostinghub.com';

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
