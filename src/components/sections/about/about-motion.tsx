'use client'

import { useEffect, useRef } from 'react'
import { useVisibleMotion } from '@/hooks/use-visible-motion'
const projectImage = (id: string) => '/projetos/' + id + '.webp'

const laptopScreens: Record<string, string[]> = {
  zaion: ['zaion', 'zaion-painel'],
  'crm-fidc': ['crm-fidc', 'crm-rotas'],
}

function LaptopMockup({ screen }: { screen: string }) {
  return (
    <svg className="about-wall-card" viewBox="0 0 859 785" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <image href={projectImage('n2commerce-gallery')} width="859" height="785" />
      <foreignObject width="859" height="785">
        <img
          src={`/projetos/vitrine/${screen}.webp`}
          alt=""
          width={460}
          height={320}
          loading="lazy"
          decoding="async"
          className="block h-[320px] w-[460px] max-w-none origin-top-left bg-[#080a12] object-contain"
          style={{
            // Align the four corners of the capture with the photographed display.
            transform: 'matrix3d(0.9198574, 0.0421459, 0, -0.0000910592, -0.1665516, 0.9543624, 0, -0.0000343379, 0, 0, 1, 0, 260, 109, 0, 1)',
          }}
        />
      </foreignObject>
    </svg>
  )
}

export function AboutWall({ projectIds }: { projectIds: string[] }) {
  const galleryItems = projectIds.flatMap<{ id: string; screen?: string }>(id =>
    laptopScreens[id]?.map(screen => ({ id: screen, screen })) ?? [{ id }],
  )
  const galleryColumns = Array.from({ length: 6 }, (_, index) =>
    galleryItems.filter((_, imageIndex) => imageIndex % 3 === index % 3),
  )

  const { ref, active } = useVisibleMotion('(prefers-reduced-motion: no-preference)', '150px')

  return (
    <div className="about-wall" ref={ref} data-moving={active || undefined} aria-hidden="true">
      <div className="about-wall-grid">
        {galleryColumns.map((column, index) => (
          <div className="about-wall-track" key={index}>
            {[0, 1].map(copy => (
              <div className="about-wall-set grid [gap:var(--wall-gap)] [padding-bottom:var(--wall-gap)]" key={copy}>
                {column.map(({ id, screen }) => screen ? (
                  <LaptopMockup key={id} screen={screen} />
                ) : (
                  <img className="about-wall-card" key={id} src={projectImage(id === 'n2commerce' ? 'n2commerce-gallery' : id)} alt="" width={400} height={256} loading="lazy" decoding="async" />
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function Relight() {
  const text = useRef<HTMLElement>(null)
  useEffect(() => {
    const element = text.current
    if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      element.dataset.relight = 'on'
      observer.disconnect()
    }, { threshold: 0.65 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return <em className="relight" ref={text}>a acender.</em>
}
