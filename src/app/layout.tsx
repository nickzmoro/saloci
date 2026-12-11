import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { siteIcon, siteLanguage, siteOrigin } from '@/lib/site-config'
import './globals.css'

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  applicationName: 'Saloci',
  icons: {
    icon: [siteIcon],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  manifest: '/manifest.webmanifest',
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={siteLanguage}>
      <head>
        <link rel="preload" href="/space-grotesk.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/open-sans.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>{children}</body>
    </html>
  )
}


