import type { Metadata, Viewport } from "next"
import { Inter, Space_Mono } from "next/font/google"
import Script from "next/script"
import "./globals.css"
import { AuthProvider } from "@/lib/contexts/AuthContext"
import { ToastProvider } from "@/components/Toast"
import { InviteHashRedirect } from "@/components/InviteHashRedirect"
import { SystemGuidance } from "@/components/SystemGuidance"

const geist = Inter({ subsets: ["latin"], variable: "--font-geist" })
const geistMono = Space_Mono({ weight: ["400", "700"], subsets: ["latin"], variable: "--font-geist-mono" })

export const metadata: Metadata = {
  title: "SL Academy Platform",
  description: "B2B Hospital Education and Management Platform",
  manifest: "/manifest.json",
  icons: { icon: '/favicon.svg' },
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
        <Script strategy="beforeInteractive" src="/theme-init.js" />
      </head>
      <body className="font-sans"><AuthProvider><ToastProvider><InviteHashRedirect />{children}<SystemGuidance /></ToastProvider></AuthProvider></body>
    </html>
  )
}
