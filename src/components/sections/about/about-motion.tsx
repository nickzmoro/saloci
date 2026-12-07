'use client'

import { useEffect, useRef } from 'react'
import { useVisibleMotion } from '@/hooks/use-visible-motion'
import { projects, projectImage } from '@/components/sections/projects/project-data'

const galleryColumns = Array.from({ length: 6 }, (_, index) =>
  projects.filter((_, projectIndex) => projectIndex % 3 === index % 3),
)

export function AboutWall() {
  const { ref, active } = useVisibleMotion('(prefers-reduced-motion: no-preference)', '150px')

  return (
    <div className="about-wall" ref={ref} data-moving={active || undefined} aria-hidden="true">
      <div className="about-wall-grid">
        {galleryColumns.map((column, index) => (
          <div className="about-wall-track" key={index}>
            {[0, 1].map(copy => (
              <div className="about-wall-set grid [gap:var(--wall-gap)] [padding-bottom:var(--wall-gap)]" key={copy}>
                {column.map(({ id }) => (
                  <img key={id} src={projectImage(id)} alt="" width={400} height={256} loading="lazy" decoding="async" />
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
