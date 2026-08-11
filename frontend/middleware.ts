import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const DOCTOR_ONLY = ['/dashboard', '/tests', '/doubts', '/schedule']
const MANAGER_ONLY = ['/manager', '/admin']
const PROTECTED = [...DOCTOR_ONLY, ...MANAGER_ONLY]

// The backend session is authoritative. In the split Vercel/Railway deployment
// it is usually not visible to Next.js, so the presence cookie remains a UI-only
// fallback; every protected API call is still validated by the backend.
const SESSION_COOKIE = 'sl_academy_session'
const SESSION_PRESENCE_COOKIE = 'sl_session_presence'

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const isProtected = PROTECTED.some(p => pathname.startsWith(p))

  if (!isProtected) {
    return NextResponse.next()
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE)
    ?? request.cookies.get(SESSION_PRESENCE_COOKIE)

  if (!sessionCookie) {
    const isManagerRoute = MANAGER_ONLY.some(p => pathname.startsWith(p))
    const loginPath = isManagerRoute ? '/login-gestor' : '/login'
    const loginUrl = new URL(loginPath, request.url)
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\..*|login|login-gestor|api).*)',
  ],
}
