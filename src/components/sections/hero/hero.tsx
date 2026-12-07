import { ContactLink } from '@/components/ui/contact-link'
import { HeroFrames } from '@/components/sections/hero/hero-frames'
import { RollingLabel } from '@/components/ui/rolling-label'

export function Hero() {
  return (
    <section className="hero-scene-track" data-hero-track aria-labelledby="hero-title">
      <div className="hero-scene">
        <div className="hero-scene-media absolute [inset:-2.734375%_0] pointer-events-none" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="hero-scene-poster" src="/hero/forest-reference.webp" width={1672} height={941} alt="" fetchPriority="high" />
          <HeroFrames />
        </div>
        <div className="hero-scene-mask absolute [inset:72.8515625%_0_0] pointer-events-none" aria-hidden="true" />
        <div className="hero-scene-content absolute [top:calc(235_*_var(--design-unit))] [left:var(--grid-inset)] [right:var(--grid-inset)]">
          <h1 data-intro-reveal id="hero-title"><span>Seu primeiro site.</span>{' '}<span>Seu sistema funcionando.</span></h1>
          <p data-intro-reveal>A Saloci cria sites e sistemas para pequenos negócios e oferece suporte técnico para manter seu atendimento funcionando.</p>
          <ContactLink data-intro-reveal topic="Site" className="primary-cta rolling-label-trigger" data-cursor-exempt aria-label="Criar ou melhorar meu site">
            <span className="primary-cta-face">
              <RollingLabel>Criar ou melhorar meu site</RollingLabel>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="primary-cta-arrow" src="/hero/arrow.svg" width={20} height={20} alt="" />
            </span>
          </ContactLink>
        </div>
      </div>
    </section>
  )
}
