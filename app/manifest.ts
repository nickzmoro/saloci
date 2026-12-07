import type { MetadataRoute } from 'next'
import { homeDescription } from './home-seo'
import { siteLanguage, siteName } from './site-config'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: siteName,
    short_name: siteName,
    description: homeDescription,
    lang: siteLanguage,
    start_url: '/',
    scope: '/',
    display: 'browser',
    background_color: '#11132f',
    theme_color: '#11132f',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  }
}
