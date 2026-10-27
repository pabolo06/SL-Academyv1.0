import { fileURLToPath } from 'node:url'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const API_URL = process.env.NEXT_PUBLIC_API_URL
if (!SUPABASE_URL) throw new Error('NEXT_PUBLIC_SUPABASE_URL is required')
if (!API_URL) throw new Error('NEXT_PUBLIC_API_URL is required')
const SUPABASE_HOST = new URL(SUPABASE_URL).host

const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      // unsafe-inline required by Next.js; unsafe-eval required in dev for HMR/React Fast Refresh
      process.env.NODE_ENV === 'development'
        ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.youtube.com"
        : "script-src 'self' 'unsafe-inline' https://www.youtube.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      `img-src 'self' data: blob: https://${SUPABASE_HOST} https://i.ytimg.com`,
      process.env.NODE_ENV === 'development'
        ? `connect-src 'self' http://localhost:8000 https://${SUPABASE_HOST} ${API_URL} wss://${SUPABASE_HOST}`
        : `connect-src 'self' https://${SUPABASE_HOST} ${API_URL} wss://${SUPABASE_HOST}`,
      "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
      "frame-ancestors 'none'",
    ].join('; '),
  },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: fileURLToPath(new URL('.', import.meta.url)),
  // ESLint runs in CI (GitHub Actions) — skip during Vercel build to avoid
  // pre-existing warnings blocking deployment.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
  // API proxying is handled by app/api/[...proxy]/route.ts (Route Handler).
  // That gives explicit control over Set-Cookie / Cookie header forwarding,
  // which is more reliable than next.config rewrites for cookie-based auth.
  reactStrictMode: true,
  transpilePackages: ['@radix-ui/react-context', '@radix-ui/react-dialog', '@radix-ui/react-dropdown-menu', '@radix-ui/react-select', '@radix-ui/react-tabs', '@radix-ui/react-toast'],

  // PWA Configuration
  experimental: {
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },

  // Image optimization
  images: {
    unoptimized: process.env.NODE_ENV === 'development',
    remotePatterns: [
      { protocol: 'https', hostname: SUPABASE_HOST },
      { protocol: 'http', hostname: 'localhost' },
    ],
    formats: ['image/avif', 'image/webp'],
  },

  // Environment variables exposed to the browser
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  },
}

export default nextConfig
