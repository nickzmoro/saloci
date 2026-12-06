'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { projects, projectImage } from './project-data'

const DriftWall = dynamic(() => import('../components/react-bits/DriftWall'), { ssr: false })
const TextLoop = dynamic(() => import('../components/react-bits/TextLoop'), { ssr: false })
const TargetCursor = dynamic(() => import('../components/react-bits/TargetCursor'), { ssr: false })

const desktopMotion = '(min-width: 801px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
const tiles = projects.map(({ id, name }) => ({ image: projectImage(id), title: name }))

function useVisibleMotion(query = desktopMotion, rootMargin = "120px") {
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

export function SiteCursor() {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    const media = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
    const sync = () => setEnabled(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  return enabled && (
    <TargetCursor
      targetSelector=":is(a[href], button:enabled, summary, input:enabled, select:enabled, textarea:enabled, [role='region'][tabindex]):not([data-cursor-exempt]):not([data-cursor-exempt] *)"
      hideDefaultCursor={false}
      cursorColor="#ffffff"
      blendMode="difference"
      size={18}
      cornerSize={5}
    />
  )
}

export function AboutWall() {
  const { ref, active } = useVisibleMotion('(prefers-reduced-motion: no-preference)', '0px')
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])

  const compact = width <= 800
  const columns = compact ? 3 : 6
  const gap = compact ? 8 : 16
  const tileWidth = Math.ceil(width / columns * 1.1)

  return (
    <div className="about-wall" ref={ref} aria-hidden="true">
      {tiles.slice(0, 6).map(({ image }) => <img key={image} src={image} alt="" loading="lazy" />)}
      {active && width > 0 && (
        <DriftWall
          items={tiles}
          columns={columns}
          tileWidth={tileWidth}
          tileHeight={Math.round(tileWidth * .64)}
          gap={gap}
          tilt={compact ? -4 : -7}
          turn={compact ? -3 : -5}
          speed={14}
          parallax={0}
          pauseOnHover={!compact}
        />
      )}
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

export function FooterLoop() {
  const { ref, active } = useVisibleMotion()
  return (
    <div className="footer-loop" ref={ref} aria-hidden="true">
      {active && <TextLoop text="Sites • Sistemas • Suporte" shape="line" speed={28} fontSize={30} letterSpacing={2} color="#ccff33" draggable={false} scrollBoost={0} />}
    </div>
  )
}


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
