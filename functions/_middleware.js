/**
 * Cloudflare Pages Edge Middleware
 * Strictly restricts the Admin Console (/admin/) to https://setup.freehostinghub.com/
 * and returns 404 for /admin paths on all other domains.
 */
const ADMIN_HOST = 'setup.freehostinghub.com';

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  const isAdminPath =
    url.pathname === '/admin' ||
    url.pathname.startsWith('/admin/') ||
    url.pathname === '/admin.txt';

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
