'use client'

import { useEffect, useRef, useState } from 'react'

const desktopMotion = '(min-width: 801px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'

export function useVisibleMotion(query = desktopMotion, rootMargin = "120px") {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const preference = matchMedia(query)
    let visible = false
    const sync = () => setActive(visible && preference.matches)
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    }, { rootMargin })
    observer.observe(element)
    preference.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      preference.removeEventListener('change', sync)
    }
  }, [query, rootMargin])

  return { ref, active }
}
