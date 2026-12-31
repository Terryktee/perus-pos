import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/feedback'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })

export const metadata: Metadata = {
  title: { default: 'Perus Cloud', template: '%s · Perus Cloud' },
  description: 'Sales, stock, staff and reports for shops, restaurants and boutiques, with tills that keep working offline.',
  icons: { icon: '/icon.svg', apple: '/apple-icon.png' },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh bg-canvas font-sans text-ink-900 antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  )
}
