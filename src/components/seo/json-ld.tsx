import { salociEmail, salociInstagram, salociLinkedIn } from '@/lib/contact-data'
import { homeDescription, homeTitle, homeUrl } from '@/lib/home-seo'
import { services } from '@/components/sections/services/services'
import { siteLanguage, siteName } from '@/lib/site-config'

const organizationId = `${homeUrl}#organizacao`
const websiteId = `${homeUrl}#site`
const profiles = [salociInstagram, salociLinkedIn].filter(Boolean)

const homeStructuredData = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': organizationId,
      name: siteName,
      url: homeUrl,
      description: homeDescription,
      logo: new URL('/saloci-logo.png', homeUrl).href,
      email: salociEmail,
      ...(profiles.length > 0 ? { sameAs: profiles } : {}),
    },
    {
      '@type': 'WebSite',
      '@id': websiteId,
      name: siteName,
      url: homeUrl,
      inLanguage: siteLanguage,
      publisher: { '@id': organizationId },
    },
    {
      '@type': 'WebPage',
      '@id': `${homeUrl}#pagina`,
      name: homeTitle,
      url: homeUrl,
      description: homeDescription,
      inLanguage: siteLanguage,
      isPartOf: { '@id': websiteId },
      about: [{ '@id': organizationId }, ...services.map(({ id }) => ({ '@id': `${homeUrl}#${id}` }))],
    },
    ...services.map(({ id, name, description }) => ({
      '@type': 'Service',
      '@id': `${homeUrl}#${id}`,
      url: `${homeUrl}#${id}`,
      name,
      description,
      provider: { '@id': organizationId },
    })),
  ],
}

export function JsonLd() {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(homeStructuredData).replace(/</g, '\\u003c') }}
    />
  )
}
