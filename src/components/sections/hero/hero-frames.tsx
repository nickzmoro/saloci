'use client'

import { useEffect, useRef } from 'react'
import { siteRevealEvent } from '@/components/motion/site-opening'
import frames from '@/components/sections/hero/hero-frame-data.json'

const source = '/hero/forest-scroll-v2.mp4'
const mobileSource = '/hero/forest-mobile-v2.mp4'
const frameRate = frames.count / frames.duration

export function HeroFrames() {
  const surface = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = surface.current
    const track = video?.closest<HTMLElement>('[data-hero-track]')
    const stage = video?.closest<HTMLElement>('.hero-scene')
    if (!video || !track || !stage) return

    const preferences = matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-data: reduce)')
    const mobile = matchMedia('(max-width: 800px)')
    let opening = document.querySelector<HTMLElement>('[data-site-opening]:not([hidden])')
    let visible = false
    let raf = 0
    let top = 0
    let height = 0
    let travel = 0

    function update() {
      raf = 0
      if (document.hidden || preferences.matches || mobile.matches) return

      const distance = window.scrollY - top
      if (distance <= 1) {
        delete video!.dataset.frame
        return
      }
      if (distance >= height || travel <= 0) return

      if (!video!.hasAttribute('src')) {
        video!.src = source
        return
      }
      if (video!.readyState < 1 || video!.seeking) return

      const progress = Math.min(1, distance / travel)
      const index = Math.round(progress * (frames.count - 1))
      const time = (index + 0.5) / frameRate
      if (Math.abs(video!.currentTime - time) >= 0.5 / frameRate) {
        video!.currentTime = time
      } else if (video!.readyState >= 2) {
        video!.dataset.frame = String(index)
      }
    }

    function schedule() {
      if (!raf) raf = requestAnimationFrame(update)
    }

    function showFrame() {
      const distance = window.scrollY - top
      if (!preferences.matches && !mobile.matches && distance > 1 && distance < height && video!.readyState >= 2) {
        video!.dataset.frame = String(Math.min(frames.count - 1, Math.floor(video!.currentTime * frameRate)))
      }
      schedule()
    }

    function measure() {
      const bounds = track!.getBoundingClientRect()
      top = bounds.top + window.scrollY
      height = bounds.height
      travel = height - stage!.offsetHeight
      schedule()
    }

    function syncPlayback() {
      if (!mobile.matches) {
        schedule()
        return
      }

      if (visible && !document.hidden && !preferences.matches) {
        void video!.play().catch(() => {})
      } else {
        video!.pause()
      }
    }

    function showPlayback() {
      if (mobile.matches && !preferences.matches) video!.dataset.playing = ''
    }

    function configure() {
      const element = video!
      element.pause()
      delete element.dataset.frame
      delete element.dataset.playing
      element.loop = mobile.matches
      if (preferences.matches || !mobile.matches || opening) {
        element.removeAttribute('src')
        element.load()
      } else {
        element.src = mobileSource
        syncPlayback()
      }
      measure()
    }

    function afterOpening() {
      opening = null
      if (mobile.matches) configure()
    }

    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (mobile.matches) syncPlayback()
    })
    intersection.observe(stage)

    const resize = new ResizeObserver(measure)
    resize.observe(track)
    resize.observe(stage)
    window.addEventListener(siteRevealEvent, afterOpening, { once: true })
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', measure, { passive: true })
    document.addEventListener('visibilitychange', syncPlayback)
    video.addEventListener('loadedmetadata', schedule)
    video.addEventListener('loadeddata', schedule)
    video.addEventListener('seeked', showFrame)
    video.addEventListener('playing', showPlayback)
    mobile.addEventListener('change', configure)
    preferences.addEventListener('change', configure)
    configure()

    return () => {
      cancelAnimationFrame(raf)
      resize.disconnect()
      intersection.disconnect()
      mobile.removeEventListener('change', configure)
      video.removeEventListener('playing', showPlayback)
      video.pause()
      window.removeEventListener(siteRevealEvent, afterOpening)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', measure)
      document.removeEventListener('visibilitychange', syncPlayback)
      video.removeEventListener('loadedmetadata', schedule)
      video.removeEventListener('loadeddata', schedule)
      video.removeEventListener('seeked', showFrame)
      preferences.removeEventListener('change', configure)
      video.removeAttribute('src')
      video.load()
    }
  }, [])

  return <video className="hero-scene-frames invisible" ref={surface} preload="auto" muted playsInline disablePictureInPicture aria-hidden="true" />
}
