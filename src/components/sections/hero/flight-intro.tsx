'use client'

import { useEffect, useRef } from 'react'
import gsap from 'gsap'

const trailCount = 23
const sessionKey = 'saloci-intro'

export function FlightIntro() {
  const overlay = useRef<HTMLDivElement>(null)
  const light = useRef<HTMLSpanElement>(null)
  const logo = useRef<HTMLImageElement>(null)
  const trail = useRef<HTMLDivElement>(null)
  const replay = useRef<HTMLButtonElement>(null)
  const controls = useRef({ play: () => {}, skip: () => {} })

  useEffect(() => {
    const surface = overlay.current!
    const spark = light.current!
    const signature = logo.current!
    const particles = Array.from(trail.current!.children) as HTMLElement[]
    const root = document.documentElement
    const preference = matchMedia('(prefers-reduced-motion: reduce)')
    let timeline: gsap.core.Timeline | undefined
    let width = 0
    let height = 0
    let logoStart = 0
    let logoWidth = 0
    let moveFocus = false

    function resize() {
      width = window.innerWidth
      height = window.innerHeight
      const logoBounds = signature.getBoundingClientRect()
      logoStart = logoBounds.left
      logoWidth = logoBounds.width
    }

    function finish() {
      if (root.dataset.intro !== 'active') return
      timeline?.kill()
      delete root.dataset.intro
      try { sessionStorage.setItem(sessionKey, '1') } catch {}
      if (moveFocus || surface.contains(document.activeElement)) replay.current?.focus({ preventScroll: true })
    }

    function path(progress: number) {
      const distance = width + 104
      const x = -52 + distance * progress
      const amplitude = Math.min(width * 0.08, height * 0.085)
      const y = height * 0.50 + amplitude * Math.cos(progress * 7.1) * 0.36
      return { x, y }
    }

    function draw(progress: number) {
      const { x, y } = path(progress)
      spark.style.transform = `translate3d(${x - 12}px,${y - 12}px,0)`
      const tailX = x - 7
      const reveal = Math.max(0, Math.min(logoWidth + 24, tailX - logoStart))
      signature.style.setProperty('--reveal', `${reveal}px`)
      particles.forEach((particle, index) => {
        const age = index / trailCount
        const behind = progress - (index + 1) * 0.010
        const tail = path(behind)
        const spray = Math.sin(index * 4.17) * (3 + age * 20)
        particle.style.transform = `translate3d(${tail.x - 7}px,${tail.y + spray}px,0) scale(${1 - age * 0.74})`
        particle.style.opacity = behind > 0 ? String((1 - age) ** 1.45 * (0.58 + 0.36 * Math.cos(index * 2.2) ** 2)) : '0'
      })
    }

    function play(fromButton = false) {
      if (preference.matches) {
        finish()
        return
      }
      timeline?.kill()
      moveFocus = fromButton
      root.dataset.intro = 'active'
      gsap.set(surface, { opacity: 1 })
      resize()
      draw(0)
      signature.src = '/saloci-logo.png'
      const flight = { progress: 0 }
      timeline = gsap.timeline({ onComplete: finish })
      timeline.to(flight, {
        progress: 1, duration: 1.78, ease: 'power1.inOut',
        onUpdate: () => draw(flight.progress),
      })
      timeline.to(surface, { opacity: 0, duration: 0.43, ease: 'power1.out' }, 1.70)
    }

    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') finish()
    }

    function changed() {
      if (preference.matches) finish()
    }

    controls.current = { play: () => play(true), skip: finish }
    if (root.dataset.intro === 'active') play()
    window.addEventListener('resize', resize)
    window.addEventListener('keydown', escape)
    preference.addEventListener('change', changed)
    return () => {
      timeline?.kill()
      window.removeEventListener('resize', resize)
      window.removeEventListener('keydown', escape)
      preference.removeEventListener('change', changed)
    }
  }, [])

  return (
    <>
      <button className="replay signal-button" type="button" ref={replay} onClick={() => controls.current.play()}>Rever abertura <span className="signal-arrow" aria-hidden="true">↗</span></button>
      <div className="intro" ref={overlay} role="region" aria-label="Abertura da Saloci">
        <div className="intro-field" aria-hidden="true" />
        {/* The official signature is revealed at the moving light. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={logo} className="intro-logo" width={1920} height={541} alt="Saloci — Web design e tecnologia" draggable={false} />
        <div className="intro-flight" aria-hidden="true">
          <div ref={trail} className="intro-trail">{Array.from({ length: trailCount }, (_, index) => <i key={index} />)}</div>
          <span className="intro-light" ref={light} />
        </div>

        <button className="intro-skip signal-button" type="button" onClick={() => controls.current.skip()}>Pular abertura <span className="signal-arrow" aria-hidden="true">→</span></button>
      </div>
    </>
  )
}






