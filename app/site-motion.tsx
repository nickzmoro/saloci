'use client'

import { RollingLabel } from './ui/rolling-label'
import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { projects, projectImage } from './project-data'
import { ArrowIcon } from './ui/arrow-icon'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'

const FlexCarousel = dynamic(() => import('../components/react-bits/FlexCarousel'), { ssr: false })
const DriftWall = dynamic(() => import('../components/react-bits/DriftWall'), { ssr: false })
const TextLoop = dynamic(() => import('../components/react-bits/TextLoop'), { ssr: false })
const TargetCursor = dynamic(() => import('../components/react-bits/TargetCursor'), { ssr: false })

const desktopMotion = '(min-width: 801px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)'
const slides = projects.map(({ id, name, category }) => ({ src: projectImage(id), title: name, subtitle: category }))
const tiles = slides.map(({ src, title }) => ({ image: src, title }))

function useVisibleMotion() {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const preference = matchMedia(desktopMotion)
    let visible = false
    const sync = () => setActive(visible && preference.matches)
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    }, { rootMargin: '120px' })
    observer.observe(element)
    preference.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      preference.removeEventListener('change', sync)
    }
  }, [])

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

export function ProjectCarousel() {
  const { ref, active } = useVisibleMotion()
  const [selected, setSelected] = useState<number | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const project = selected === null ? undefined : projects[selected]

  function openProject(index: number) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSelected(index)
  }

  return (
    <div className="portfolio-preview" ref={ref}>
      <div className="portfolio-preview-static" role="region" aria-label="Galeria de projetos">
        {slides.map(({ src, title }, index) => (
          <button className="rolling-label-trigger" type="button" key={src} onClick={() => openProject(index)} aria-label={'Ver detalhes de ' + title}>
            <img src={src} alt="" loading="lazy" decoding="async" />
            <span><RollingLabel>{title}</RollingLabel><ArrowIcon /></span>
          </button>
        ))}
      </div>
      {active && (
        <FlexCarousel
          items={slides}
          preset="liquid"
          fit="landscape"
          cardHeight={0.73}
          intro="none"
          autoplay={false}
          focusOnClick={false}
          onSelect={openProject}
        />
      )}
      <Dialog open={!!project} onOpenChange={(open) => { if (!open) setSelected(null) }}>
        {project && (
          <DialogContent
            className="hero-dialog-content portfolio-dialog"
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              opener.current?.focus({ preventScroll: true })
            }}
          >
            <img src={projectImage(project.id)} alt={'Prévia de ' + project.name} width={800} height={520} />
            <p className="portfolio-category">{project.category}</p>
            <DialogTitle>{project.name}</DialogTitle>
            <DialogDescription>{project.description}</DialogDescription>
            <p>{project.highlights}</p>
            {project.url && <a className="section-link rolling-label-trigger" href={project.url}><RollingLabel>Abrir site</RollingLabel> <ArrowIcon /></a>}
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}

export function AboutWall() {
  const { ref, active } = useVisibleMotion()
  return (
    <div className="about-wall" ref={ref} aria-hidden="true">
      {tiles.slice(0, 6).map(({ image }) => <img key={image} src={image} alt="" loading="lazy" />)}
      {active && (
        <DriftWall items={tiles} columns={6} tileWidth={280} tileHeight={175} tilt={-7} turn={-5} speed={14} parallax={0} />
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

