import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const DOCTOR_ONLY = ['/dashboard', '/tests', '/doubts', '/schedule']
const MANAGER_ONLY = ['/manager', '/admin']
const PROTECTED = [...DOCTOR_ONLY, ...MANAGER_ONLY]

const SESSION_COOKIE = 'sl_academy_session'

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const isProtected = PROTECTED.some(p => pathname.startsWith(p))

  if (!isProtected) {
    return NextResponse.next()
  }

  const sessionCookie = request.cookies.get(SESSION_COOKIE)

  if (!sessionCookie) {
    const loginUrl = new URL('/login', request.url)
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
