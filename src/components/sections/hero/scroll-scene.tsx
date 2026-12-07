import { HeroActions } from '@/components/sections/hero/hero-actions'

export function ScrollScene() {
  return (
    <section className="scroll-scene" aria-labelledby="scroll-title">
      <div className="scroll-scene-stage">
        <div className="scroll-scene-copy">
          <h2 id="scroll-title">O que seu negócio <em>precisa agora?</em></h2>
        </div>
        <HeroActions routes />
      </div>
    </section>
  )
}

