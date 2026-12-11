import type { MetadataRoute } from 'next'
import { homeDescription } from '@/lib/home-seo'
import { siteIcon, siteLanguage, siteName } from '@/lib/site-config'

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
    icons: [{ src: siteIcon.url, sizes: siteIcon.sizes, type: siteIcon.type }],
  }
}
