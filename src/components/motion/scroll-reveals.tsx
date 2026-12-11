'use client'

import { useEffect, useRef } from 'react'
import { gsap } from 'gsap'
import { siteRevealEvent } from './site-opening'

const revealStart = { opacity: 0.18, y: 12, filter: 'blur(4px)' }
const revealEnd = {
  opacity: 1,
  y: 0,
  filter: 'blur(0px)',
  duration: 0.58,
  ease: 'power2.out',
  clearProps: 'opacity,transform,filter',
}

export function ScrollReveals() {
  const marker = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const landing = marker.current?.closest('.landing')
    if (!landing) return

    const motion = gsap.matchMedia()

    motion.add('(prefers-reduced-motion: no-preference)', (context) => {
      const revealIntro = context.add('revealIntro', () => {
        if (window.scrollY > 1) return
        const intro = Array.from(landing.querySelectorAll<HTMLElement>('[data-intro-reveal]'))
          .filter(element => element.getClientRects().length > 0)

        gsap.fromTo(intro, revealStart, { ...revealEnd, stagger: 0.065 })
      }) as () => void

      const opening = landing.querySelector<HTMLElement>('[data-site-opening]')
      if (opening && !opening.hidden) {
        window.addEventListener(siteRevealEvent, revealIntro, { once: true })
      } else {
        revealIntro()
      }

      const reveal = context.add('revealOnEnter', (element: HTMLElement) => {
        gsap.fromTo(element, revealStart, revealEnd)
      })
      const observer = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue
          observer.unobserve(target)
          reveal(target)
        }
      })
      for (const element of landing.querySelectorAll<HTMLElement>('[data-scroll-reveal]')) {
        if (element.getBoundingClientRect().top >= window.innerHeight) observer.observe(element)
      }

      return () => {
        observer.disconnect()
        window.removeEventListener(siteRevealEvent, revealIntro)
      }
    }, landing)

    return () => motion.revert()
  }, [])

  return <span ref={marker} hidden />
}
