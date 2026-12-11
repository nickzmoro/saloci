'use client'

import { useEffect, useRef } from 'react'
import StaggeredMenu from '@/components/react-bits/StaggeredMenu'
import { RollingLabel } from '@/components/ui/rolling-label'

const navigation = [
  { label: 'Serviços', href: '#servicos' },
  { label: 'Projetos', href: '#projetos' },
  { label: 'Sobre', href: '#sobre' },
  { label: 'Contato', href: '#contato' },
]

export function SiteHeader() {
  const header = useRef<HTMLElement>(null)
  const brand = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    const element = header.current!
    const logo = brand.current!
    const hero = document.querySelector<HTMLElement>('[data-hero-track]')
    const scene = hero?.querySelector<HTMLElement>('.hero-scene')
    const surfaces = Array.from(document.querySelectorAll<HTMLElement>('main > section, .site-footer'))
    if (!hero || !scene) return
    const desktop = window.matchMedia('(min-width: 801px)')
    let raf = 0

    function update() {
      raf = 0
      const heroBounds = hero!.getBoundingClientRect()
      const logoBounds = logo.getBoundingClientRect()
      const probe = (logoBounds.top + logoBounds.bottom) / 2
      const stageHeight = scene!.offsetHeight
      const runway = heroBounds.height - stageHeight
      const floating = runway > 1
        ? heroBounds.bottom <= stageHeight + 1
        : heroBounds.bottom <= probe

      const maskHeight = desktop.matches ? Number.parseFloat(getComputedStyle(element, '::before').height) : 0
      const surfaceProbe = Math.max(probe, maskHeight * 0.8)
      const surface = surfaces.find(section => {
        const bounds = section.getBoundingClientRect()
        return bounds.top <= surfaceProbe && bounds.bottom > surfaceProbe
      })
      const tone = surface?.matches('.scroll-scene, .light-section, [data-header-tone="light"]') ? 'light' : 'dark'
      const style = surface && getComputedStyle(surface)
      const paletteColor = !desktop.matches && style?.getPropertyValue('--panel-bg').trim()
      const background = style?.backgroundColor
      const color = paletteColor || (background !== 'rgba(0, 0, 0, 0)' ? background : undefined) || ''
      if (element.style.getPropertyValue('--header-mask-color') !== color) {
        element.style.setProperty('--header-mask-color', color)
      }
      const scrolled = String(window.scrollY > 0)
      if (element.dataset.scrolled !== scrolled) element.dataset.scrolled = scrolled
      if (element.dataset.floating !== String(floating)) element.dataset.floating = String(floating)
      if (element.dataset.tone !== tone) element.dataset.tone = tone

      if (desktop.matches && surface?.matches('.portfolio') &&
        surface.getAnimations().some(animation => animation.playState === 'running')) {
        schedule()
      }
    }

    function schedule() {
      if (!raf) raf = requestAnimationFrame(update)
    }

    const resize = new ResizeObserver(schedule)
    resize.observe(hero)
    resize.observe(document.documentElement)
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    window.addEventListener('saloci:portfolio-tone', schedule)
    element.addEventListener('transitionend', schedule)
    update()

    return () => {
      cancelAnimationFrame(raf)
      resize.disconnect()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('saloci:portfolio-tone', schedule)
      element.removeEventListener('transitionend', schedule)
    }
  }, [])

  return (
    <header className="site-header" ref={header} data-floating="false" data-tone="dark">
      <div className="header-bar">
        <a data-intro-reveal className="header-brand flex-none" href="#inicio" aria-label="Saloci — início" ref={brand}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="site-logo-light" src="/hero/signature-288.webp" srcSet="/hero/signature-288.webp 288w, /hero/signature-576.webp 576w" sizes="(max-width: 800px) 148px, clamp(120px, 9.0625vw, 192px)" width={1919} height={415} alt="" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="site-logo-dark invisible" fetchPriority="low" src="/hero/signature-dark-288.webp" srcSet="/hero/signature-dark-288.webp 288w, /hero/signature-dark-576.webp 576w" sizes="(max-width: 800px) 148px, clamp(120px, 9.0625vw, 192px)" width={1919} height={415} alt="" />
        </a>
        <nav data-intro-reveal className="header-nav" aria-label="Navegação principal">
          {navigation.map(({ label, href }) => (
            <a className="rolling-label-trigger" href={href} aria-label={label} key={href}>
              <RollingLabel>{label}</RollingLabel>
            </a>
          ))}
        </nav>
      </div>
      <div className="mobile-navigation">
          <StaggeredMenu
            isFixed
            colors={['#3036b8', '#ccff33']}
            items={navigation.map(({ label, href }) => ({ label, ariaLabel: label, link: href }))}
            displaySocials={false}
            displayItemNumbering={false}
            changeMenuColorOnOpen={false}
            accentColor="#3036b8"
          />
        </div>
    </header>
  )
}





