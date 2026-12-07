'use client'

import { useEffect, useRef } from 'react'

export function ViewportFlight() {
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const viewport = frame.current!
    const hero = document.querySelector<HTMLElement>('[data-hero-track]')
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const data = matchMedia('(prefers-reduced-data: reduce)')
    let generation = 0
    let dispose: (() => void) | undefined

    function start() {
      if (hero ? hero.getBoundingClientRect().bottom > 0 : window.scrollY < 4) return
      window.removeEventListener('scroll', start)
      const attempt = generation
      void import('@/components/sections/hero/firefly/scroll-flight').then(({ mountScrollFlight }) => {
        if (attempt === generation) dispose = mountScrollFlight(viewport)
      }).catch(() => {
        if (attempt === generation) delete viewport.dataset.flight
      })
    }

    function sync() {
      generation++
      window.removeEventListener('scroll', start)
      dispose?.()
      dispose = undefined
      if (motion.matches || data.matches) return
      window.addEventListener('scroll', start, { passive: true })
      start()
    }

    motion.addEventListener('change', sync)
    data.addEventListener('change', sync)
    sync()
    return () => {
      generation++
      motion.removeEventListener('change', sync)
      data.removeEventListener('change', sync)
      window.removeEventListener('scroll', start)
      dispose?.()
    }
  }, [])

  return <div ref={frame} className="viewport-flight" aria-hidden="true" />
}


