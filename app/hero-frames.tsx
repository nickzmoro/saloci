'use client'

import { useEffect, useRef } from 'react'
import frames from './hero-frame-data.json'

const frameDirectory = '/forest-frames-original/'
const concurrency = 3
const cacheSize = 7

export function HeroFrames() {
  const surface = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const viewport = surface.current!
    const track = viewport.closest<HTMLElement>('[data-hero-track]')
    const stage = viewport.closest<HTMLElement>('.figma-hero')
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const data = matchMedia('(prefers-reduced-data: reduce)')
    if (!track || !stage) return

    let sequence = 0
    let raf = 0
    let cleanup: (() => void) | undefined

    function start() {
      cleanup?.()
      delete viewport.dataset.frame
      viewport.replaceChildren()
      if (motion.matches || data.matches) return
      const id = ++sequence
      const cache = new Map<number, HTMLImageElement>()
      const pending = new Set<number>()
      const failed = new Set<number>()
      let target = -1
      let direction = 1
      let drawn = -1
      let active = false
      let playhead = 0

      function paint(index: number, image: HTMLImageElement) {
        viewport.replaceChildren(image)
        drawn = index
        viewport.dataset.frame = String(index)
      }

      function showNearest() {
        let best = drawn
        let delta = drawn < 0 ? Infinity : Math.abs(drawn - target)
        for (const index of cache.keys()) {
          const next = Math.abs(index - target)
          if (next < delta) {
            best = index
            delta = next
          }
        }
        if (best !== drawn) {
          const image = cache.get(best)
          if (image) paint(best, image)
        }
      }

      function loadNearby() {
        if (!active || id !== sequence || document.hidden) return
        for (const offset of [0, direction, direction * 2, -direction, direction * 3, -direction * 2]) {
          if (pending.size >= concurrency) break
          const index = target + offset
          if (index < 0 || index >= frames.count || cache.has(index) || pending.has(index) || failed.has(index)) continue

          const image = new Image(frames.width, frames.height)
          image.alt = ''
          image.decoding = 'async'
          pending.add(index)
          image.src = frameDirectory + String(index).padStart(3, '0') + '.webp'
          void image.decode().then(() => {
            if (id !== sequence || !active) return
            cache.set(index, image)
            if (cache.size > cacheSize) {
              let farthest = index
              for (const candidate of cache.keys()) {
                if (Math.abs(candidate - target) > Math.abs(farthest - target)) farthest = candidate
              }
              cache.delete(farthest)
            }
            if (active) showNearest()
          }).catch(() => failed.add(index)).finally(() => {
            pending.delete(index)
            loadNearby()
          })
        }
      }

      function update() {
        raf = 0
        if (document.hidden) return
        const bounds = track!.getBoundingClientRect()
        const travel = bounds.height - stage!.offsetHeight
        active = bounds.bottom > 0 && bounds.top < -1 && travel > 0
        if (!active) {
          if (bounds.bottom <= 0) cache.clear()
          if (bounds.top >= -1) {
            delete viewport.dataset.frame
            drawn = -1
            target = -1
            playhead = 0
          }
          return
        }
        const progress = Math.max(0, Math.min(1, -bounds.top / travel))
        const position = progress * (frames.count - 1)
        const gap = position - playhead
        playhead = Math.abs(gap) < 0.21 ? position : playhead + gap * 0.34
        const index = Math.round(playhead)
        if (index !== target) direction = index > target ? 1 : -1
        target = index
        showNearest()
        loadNearby()
        if (playhead !== position) requestUpdate()
      }

      function requestUpdate() {
        if (!raf) raf = requestAnimationFrame(update)
      }

      const resize = new ResizeObserver(requestUpdate)
      resize.observe(track)
      window.addEventListener('scroll', requestUpdate, { passive: true })
      document.addEventListener('visibilitychange', requestUpdate)
      requestUpdate()

      cleanup = () => {
        sequence++
        cancelAnimationFrame(raf)
        raf = 0
        resize.disconnect()
        window.removeEventListener('scroll', requestUpdate)
        document.removeEventListener('visibilitychange', requestUpdate)
      }
    }

    motion.addEventListener('change', start)
    data.addEventListener('change', start)
    start()
    return () => {
      cleanup?.()
      motion.removeEventListener('change', start)
      data.removeEventListener('change', start)
    }
  }, [])

  return <div className="figma-hero-frames" ref={surface} aria-hidden="true" />
}





