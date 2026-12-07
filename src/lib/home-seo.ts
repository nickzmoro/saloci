import type { Metadata } from 'next'
import { siteName, siteOrigin } from '@/lib/site-config'

export const homeUrl = `${siteOrigin}/`
export const homeTitle = 'Saloci | Criação de sites e sistemas para pequenos negócios'
export const homeDescription = 'A Saloci cria sites, landing pages e sistemas sob medida para pequenos negócios, com suporte técnico para manter seu site, formulários e integrações funcionando.'
const shareImage = {
  url: '/saloci-compartilhamento.jpg',
  width: 1200,
  height: 630,
  type: 'image/jpeg',
  alt: 'Saloci, web design e tecnologia. Seu primeiro site. Seu sistema funcionando.',
}

export const homeMetadata: Metadata = {
  title: homeTitle,
  description: homeDescription,
  alternates: { canonical: homeUrl },
  robots: { 'max-image-preview': 'large' },
  openGraph: {
    type: 'website',
    siteName,
    locale: 'pt_BR',
    url: homeUrl,
    title: homeTitle,
    description: homeDescription,
    images: [shareImage],
  },
  twitter: {
    card: 'summary_large_image',
    title: homeTitle,
    description: homeDescription,
    images: [{ url: shareImage.url, alt: shareImage.alt }],
  },
}
