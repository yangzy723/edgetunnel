import {
  eatPoolAPI,
  eatMealsAPI
} from './eat-api.js';
import {
  EAT_HTML, EAT_ETAG
} from './eat-page.js';
import { DRAW_HTML, DRAW_ETAG } from './draw-page.js';
import { drawAPI } from './draw-api.js';
import { STOCK_HTML, STOCK_ETAG } from './stock-page.js';
import { stockAPI } from './stock-api.js';

// Returning null delegates the original Request, env and ctx to the host application.
export async function handleAppRoutes(request, env) {
  if ((request.headers.get('Upgrade') || '').trim()) return null;
  const {
    pathname
  } = new URL(request.url);
  if (/^\/Test-[A-D]\/?$/.test(pathname) && ['GET','HEAD'].includes(request.method)) {
    const destination = new URL(request.url);
    destination.pathname = '/music/' + pathname.split('/')[1] + '/';
    return Response.redirect(destination.href,302);
  }
  if (pathname === '/eat/api/pool') return eatPoolAPI(request, env);
  if (pathname === '/eat/api/meals') return eatMealsAPI(request, env);
  if (pathname.startsWith('/draw/api/')) return drawAPI(request, env);
  if (pathname.startsWith('/stock/api/')) return stockAPI(request, env);
  if (['/stock/app.js','/stock/motion.js','/stock/styles.css','/stock/icon.svg'].includes(pathname) &&
    ['GET','HEAD'].includes(request.method)) return env.ASSETS?.fetch(request) ?? new Response('Not found',{status:404});
  const isDraw = pathname === '/draw' || pathname === '/draw/';
  const isStock = pathname === '/stock' || pathname === '/stock/';
  if ((pathname === '/eat' || pathname === '/eat/' || isDraw || isStock) &&
    (request.method === 'GET' || request.method === 'HEAD')) {
    const html = isStock ? STOCK_HTML : isDraw ? DRAW_HTML : EAT_HTML;
    const etag = isStock ? STOCK_ETAG : isDraw ? DRAW_ETAG : EAT_ETAG;
    const headers = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'ETag': etag,
      ...(isStock ? {'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"} : {}),
    };
    const matches = (request.headers.get('If-None-Match') || '').split(',').some(value =>
      value.trim() === '*' || value.trim().replace(/^W\//, '') === etag);
    if (matches) return new Response(null, { status: 304, headers });
    return new Response(request.method === 'HEAD' ? null : html, { headers });
  }
  return null;
}

// Also works without the upstream project, as a separate Pages/Workers application.
export default {
  async fetch(request, env, ctx) {
    const response = await handleAppRoutes(request, env, ctx);
    if (response) return response;
    const url = new URL(request.url);
    if (url.pathname === '/' && ['GET', 'HEAD'].includes(request.method)) {
      return Response.redirect(new URL('/eat', url).href, 302);
    }
    return new Response('Not found', {
      status: 404
    });
  },
};
