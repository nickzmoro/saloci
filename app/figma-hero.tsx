import { ContactLink } from './contact-link'
import { HeroFrames } from './hero-frames'
import { RollingLabel } from './ui/rolling-label'

export function FigmaHero() {
  return (
    <section className="figma-hero-track" data-hero-track aria-labelledby="hero-title">
      <div className="figma-hero">
        <div className="figma-hero-media" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="figma-hero-poster" src="/figma-hero/forest-reference.webp" width={1672} height={941} alt="" fetchPriority="high" />
          <HeroFrames />
        </div>
        <div className="figma-hero-mask" aria-hidden="true" />
        <div className="figma-hero-content">
          <h1 id="hero-title"><span>Seu primeiro site.</span>{' '}<span>Seu sistema funcionando.</span></h1>
          <p>A Saloci cria sites e sistemas para pequenos negócios e oferece suporte técnico para manter seu atendimento funcionando.</p>
          <ContactLink topic="Site" className="figma-hero-cta rolling-label-trigger" data-cursor-exempt aria-label="Criar ou melhorar meu site">
            <span className="figma-hero-cta-face">
              <RollingLabel>Criar ou melhorar meu site</RollingLabel>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="figma-hero-cta-arrow" src="/figma-hero/arrow.svg" width={20} height={20} alt="" />
            </span>
          </ContactLink>
        </div>
      </div>
    </section>
  )
}






