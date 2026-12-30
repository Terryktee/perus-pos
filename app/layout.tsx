import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/feedback'
import { DemoControlsDrawer } from '@/components/shell/connectivity'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })

export const metadata: Metadata = {
  title: 'Perus POS — Offline-First Point of Sale & Business Management',
  description: 'Modern offline-first POS and cloud management platform for retail supermarkets, restaurants, and clothing boutiques.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh bg-canvas font-sans text-ink-900 antialiased">
        {children}
        <Toaster />
        <DemoControlsDrawer />
      </body>
    </html>
  )
}
