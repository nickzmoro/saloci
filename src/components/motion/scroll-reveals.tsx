'use client'

import { useEffect, useRef } from 'react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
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

    gsap.registerPlugin(ScrollTrigger)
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

      for (const element of landing.querySelectorAll<HTMLElement>('[data-scroll-reveal]')) {
        if (element.getBoundingClientRect().top < window.innerHeight) continue

        gsap.fromTo(
          element,
          revealStart,
          {
            ...revealEnd,
            immediateRender: false,
            scrollTrigger: {
              trigger: element,
              start: 'top bottom',
              once: true,
              fastScrollEnd: true,
            },
          },
        )
      }
      return () => window.removeEventListener(siteRevealEvent, revealIntro)
    }, landing)

    return () => motion.revert()
  }, [])

  return <span ref={marker} hidden />
}
