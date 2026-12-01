/**
 * Cloudflare Pages Edge Middleware
 * Routes requests on https://setup.freehostinghub.com/ directly to the Admin Console (/admin/)
 * while keeping the URL clean and applying noindex security headers.
 */
export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  if (host === 'setup.freehostinghub.com' || host.startsWith('setup.')) {
    const isAsset =
      url.pathname.startsWith('/_next/') ||
      url.pathname.startsWith('/tinymce/') ||
      /\.[a-zA-Z0-9]+$/.test(url.pathname);

    if (isAsset) {
      return next();
    }

    if (url.pathname === '/' || url.pathname === '') {
      const adminUrl = new URL('/admin/', url.origin);
      const response = await env.ASSETS.fetch(new Request(adminUrl.toString(), request));
      const secured = new Response(response.body, response);
      secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return secured;
    }

    const res = await next();
    const secured = new Response(res.body, res);
    secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return secured;
  }

  return next();
}
