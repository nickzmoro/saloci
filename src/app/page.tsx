import { SiteOpening } from '@/components/motion/site-opening'
import { ScrollReveals } from '@/components/motion/scroll-reveals'
import { FloatingWhatsApp } from '@/components/ui/floating-whatsapp'
import { RollingLabel } from '@/components/ui/rolling-label'
import { Hero } from '@/components/sections/hero/hero'
import { SiteHeader } from '@/components/layout/header'

import { Services } from '@/components/sections/services/services'
import { ProjectExamples } from '@/components/sections/projects/project-examples'
import { WorkProcess } from '@/components/sections/method/work-process'
import { About } from '@/components/sections/about/about'

import { Questions } from '@/components/sections/faq/questions'
import { Contact } from '@/components/sections/contact/contact'
import { SiteFooter } from '@/components/layout/footer'
import { SiteCursor } from '@/components/motion/site-cursor'
import { homeMetadata } from '@/lib/home-seo'
import { JsonLd } from '@/components/seo/json-ld'

export const metadata = homeMetadata

export default function Home() {
  return (
    <div className="landing" id="inicio">
      <JsonLd />
      <SiteOpening />
      <a className="skip-content rolling-label-trigger" href="#conteudo"><RollingLabel>Ir para o conteúdo</RollingLabel></a>
      <SiteHeader />
      <main id="conteudo">
        <Hero />

        <Services />
        <ProjectExamples />
        <WorkProcess />
        <About />

        <Questions />
        <Contact />
        <ScrollReveals />
      </main>
      <SiteFooter />
      <FloatingWhatsApp />
      <SiteCursor />
    </div>
  )
}
