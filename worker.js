/**
 * Cloudflare Workers Assets Edge Router
 * Serves the Admin Console (/admin/) directly at https://setup.freehostinghub.com/
 * while routing all other hosts (freehostinghub.com, www, preview URLs) normally.
 */
const worker = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    if (host === 'setup.freehostinghub.com' || host.startsWith('setup.')) {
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
