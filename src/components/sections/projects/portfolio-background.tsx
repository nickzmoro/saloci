'use client'

import { useEffect, useRef } from 'react'

export function PortfolioBackground() {
  const marker = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const section = marker.current?.closest<HTMLElement>('.portfolio')
    if (!section) return

    const panels = [...section.querySelectorAll<HTMLElement>('.portfolio-panel')]
    let raf = 0

    function update() {
      raf = 0
      const probe = window.innerHeight * .42
      const bounds = section!.getBoundingClientRect()
      if (bounds.bottom <= 0 || bounds.top >= window.innerHeight) return

      const panel = panels.find(item => {
        const rect = item.getBoundingClientRect()
        return rect.top <= probe && rect.bottom > probe
      })
      const palette = panel?.dataset.palette ?? (bounds.bottom <= probe ? panels.at(-1)?.dataset.palette : undefined) ?? 'night'
      if (section!.dataset.palette === palette) return

      section!.dataset.palette = palette
      section!.dataset.headerTone = palette === 'lime' || palette === 'ice' ? 'light' : 'dark'
      window.dispatchEvent(new Event('saloci:portfolio-tone'))
    }

    function schedule() {
      if (!raf) raf = requestAnimationFrame(update)
    }

    const resize = new ResizeObserver(schedule)
    resize.observe(section)
    resize.observe(document.documentElement)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, { passive: true })
    update()

    return () => {
      resize.disconnect()
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule)
    }
  }, [])

  return <span ref={marker} hidden />
}
