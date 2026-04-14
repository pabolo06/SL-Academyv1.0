import type { Metadata, Viewport } from "next"
import { Outfit, Space_Mono } from "next/font/google"
import "./globals.css"
import { AuthProvider } from "@/lib/contexts/AuthContext"

const geist = Outfit({ subsets: ["latin"], variable: "--font-geist" })
const geistMono = Space_Mono({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-geist-mono" })

// Disable static prerendering for pages that use dynamic data and auth context
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: "SL Academy Platform",
  description: "B2B Hospital Education and Management Platform",
  manifest: "/manifest.json",
}

// themeColor and viewport must be exported separately in Next.js 14+
export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR" className={`${geist.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* Apply saved theme before first paint to prevent flash */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){try{var t=localStorage.getItem('oslo-theme')||'dark';if(t==='dark')document.documentElement.classList.add('dark');}catch(e){}})();` }} />
      </head>
      <body className="font-sans"><AuthProvider>{children}</AuthProvider></body>
    </html>
  )
}
