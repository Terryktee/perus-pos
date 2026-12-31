import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/feedback'

// Downloaded when the screens are built, then served from this computer.
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })

export const metadata: Metadata = { title: 'Perus POS', description: 'Perus point of sale', icons: { icon: '/icon.svg', apple: '/apple-icon.png' } }

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh bg-canvas font-sans text-ink-900 antialiased">
        {children}
        <Toaster side="left" />
      </body>
    </html>
  )
}
