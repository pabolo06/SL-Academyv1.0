/**
 * API proxy route — forwards all /api/* requests to the FastAPI backend.
 *
 * Using an explicit Route Handler instead of next.config.mjs rewrites gives
 * us guaranteed cookie forwarding (both Set-Cookie from backend → browser and
 * Cookie from browser → backend). Next.js rewrites are reliable for request
 * routing but can behave inconsistently with Set-Cookie headers in some
 * Next.js versions / deployment environments.
 */
import { NextRequest, NextResponse } from 'next/server';

// Server-side target for the API proxy. In production we prefer an explicit
// internal URL when provided, but fall back to NEXT_PUBLIC_API_URL — which is
// required at build time and points at the backend origin — so the proxy never
// silently degrades to localhost (which yields 502 "Backend unreachable").
const BACKEND = (
  process.env.NODE_ENV === 'development'
    ? 'http://localhost:8000'
    : process.env.NEXT_PUBLIC_BACKEND_INTERNAL_URL ||
      process.env.NEXT_PUBLIC_API_URL ||
      'http://localhost:8000'
).replace(/\/+$/, '');

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

// Node fetch transparently decodes compressed upstream responses before the
// body is rebuilt below, so these entity headers no longer describe it.
const REBUILT_BODY_HEADERS = new Set(['content-encoding', 'content-length']);

async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const targetUrl = `${BACKEND}${pathname}${search}`;

  // Build forwarded request headers — copy everything except hop-by-hop
  const forwardHeaders = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key.toLowerCase()) && key.toLowerCase() !== 'host') {
      forwardHeaders.set(key, value);
    }
  });

  let body: ArrayBuffer | null = null;
  if (!['GET', 'HEAD'].includes(request.method)) {
    body = await request.arrayBuffer();
  }

  let backendRes: Response;
  try {
    backendRes = await fetch(targetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: body ?? undefined,
      // Node fetch doesn't send cookies automatically — we rely on
      // the explicit Cookie header forwarded above from the browser.
      credentials: 'omit',
      // Prevent Node from auto-following redirects so 3xx pass through
      redirect: 'manual',
      // Opt out of Next.js fetch cache — every request must hit the backend live.
      cache: 'no-store',
    });
  } catch (err) {
    console.error('[proxy] backend unreachable:', err);
    return NextResponse.json({ detail: 'Backend unreachable' }, { status: 502 });
  }

  // Build response headers — forward everything from backend, including Set-Cookie
  const resHeaders = new Headers();
  backendRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP.has(lower) || REBUILT_BODY_HEADERS.has(lower)) return;
    // append (not set) preserves multiple Set-Cookie headers
    if (lower === 'set-cookie') {
      resHeaders.append('set-cookie', value);
    } else {
      resHeaders.set(key, value);
    }
  });

  // 204/304 have no body — passing a body to NextResponse with these statuses throws in Next.js 14
  const noBody = backendRes.status === 204 || backendRes.status === 304;
  const responseBody = noBody ? null : await backendRes.arrayBuffer();

  return new NextResponse(responseBody, {
    status: backendRes.status,
    headers: resHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
export const HEAD = proxy;
