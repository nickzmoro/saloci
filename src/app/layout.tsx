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

      <body>{children}</body>
    </html>
  )
}


