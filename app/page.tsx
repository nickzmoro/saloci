import { RollingLabel } from './ui/rolling-label'
import { FigmaHero } from './figma-hero'
import { SiteHeader } from './site-header'

import { Services } from './services'
import { ProjectExamples } from './project-examples'
import { WorkProcess } from './work-process'
import { About } from './about'

import { Questions } from './questions'
import { Contact } from './contact'
import { SiteFooter } from './site-footer'
import { SiteCursor } from './site-motion'

export default function Home() {
  return (
    <div className="landing" id="inicio">
      <a className="skip-content rolling-label-trigger" href="#conteudo"><RollingLabel>Ir para o conteúdo</RollingLabel></a>
      <SiteHeader />
      <main id="conteudo">
        <FigmaHero />

        <Services />
        <ProjectExamples />
        <WorkProcess />
        <About />

        <Questions />
        <Contact />
      </main>
      <SiteFooter />
      <SiteCursor />
    </div>
  )
}







