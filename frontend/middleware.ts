import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const DOCTOR_ONLY = ['/dashboard', '/tests', '/doubts', '/schedule']
const MANAGER_ONLY = ['/manager', '/admin']
const PROTECTED = [...DOCTOR_ONLY, ...MANAGER_ONLY]

// Lightweight presence cookie set by client-side JS on the Vercel domain after
// a successful login. The actual auth cookie (sl_academy_session) is httpOnly
// and set by Railway — a different domain — so Next.js middleware can't read it.
// Security is enforced by Railway on every API call; this cookie is UI-only.
const SESSION_COOKIE = 'sl_session_presence'

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const isProtected = PROTECTED.some(p => pathname.startsWith(p))

  if (!isProtected) {
    return NextResponse.next()
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE)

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
