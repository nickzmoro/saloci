import type { MetadataRoute } from 'next'
import { siteOrigin } from './site-config'

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${siteOrigin}/` }]
}
