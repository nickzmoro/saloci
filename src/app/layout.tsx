import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { siteLanguage, siteOrigin } from '@/lib/site-config'
import './globals.css'

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={siteLanguage}>

      <body>{children}</body>
    </html>
  )
}


