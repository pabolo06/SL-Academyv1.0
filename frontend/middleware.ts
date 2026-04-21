import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

const DOCTOR_ONLY = ['/dashboard', '/tests', '/doubts', '/schedule']
const MANAGER_ONLY = ['/manager', '/admin']
const PROTECTED = [...DOCTOR_ONLY, ...MANAGER_ONLY]

export async function middleware(request: NextRequest) {
  const response = NextResponse.next({
    request: { headers: request.headers },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value)
            response.cookies.set(name, value, options)
          })
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  const pathname = request.nextUrl.pathname
  const isProtected = PROTECTED.some(p => pathname.startsWith(p))

  if (!user && isProtected) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  if (user) {
    // Try to get role from JWT metadata first (zero DB query)
    const role = (user.app_metadata?.role || user.user_metadata?.role) as string | undefined

    // If role not in JWT, fall back to DB query
    let resolvedRole = role
    if (!resolvedRole) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single()
      resolvedRole = profile?.role
    }

    const isDoctorOnly = DOCTOR_ONLY.some(p => pathname.startsWith(p))
    const isManagerOnly = MANAGER_ONLY.some(p => pathname.startsWith(p))

    if (isDoctorOnly && resolvedRole !== 'doctor') {
      return NextResponse.redirect(new URL('/manager/dashboard', request.url))
    }
    if (isManagerOnly && resolvedRole !== 'manager') {
      return NextResponse.redirect(new URL('/dashboard', request.url))
    }
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\..*|login|api).*)',
  ],
}
