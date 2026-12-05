import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import './globals.css'

export const metadata: Metadata = {
  title: 'Saloci | Web design e tecnologia',
  description: 'Sites e suporte para pequenos negócios. Seu primeiro site. Seu sistema funcionando.',
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">

      <body>{children}</body>
    </html>
  )
}


