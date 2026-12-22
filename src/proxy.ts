import { NextResponse, type NextRequest } from 'next/server';
import { clientKey, limitRequest } from '@/lib/api/rate-limit';
import { withCors } from '@/lib/api/cors';

/** Rate limits for the public API. Simulations have an extra limit in their own routes. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Preflights are free, health is for monitoring, feedback has its own limit.
  if (request.method === 'OPTIONS' || pathname === '/api/v1/health' || pathname === '/api/feedback') {
    return NextResponse.next();
  }

  const isPublicApi = pathname.startsWith('/api/v1/') || pathname === '/api/mcp';
  const kind = isPublicApi ? 'api' : pathname.startsWith('/api/bag/') ? 'bag' : 'geo';
  const wait = limitRequest(kind, clientKey(request.headers));
  if (wait === 0) return NextResponse.next();

  const init = { status: 429, headers: { 'Retry-After': String(wait) } };
  return isPublicApi
    ? withCors({ error: `Rate limit exceeded. Try again in ${wait} seconds.` }, init)
    : NextResponse.json({ error: `Te veel aanvragen. Probeer het over ${wait} seconden opnieuw.` }, init);
}

export const config = { matcher: '/api/:path*' };
