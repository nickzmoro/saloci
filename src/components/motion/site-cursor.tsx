'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'

const TargetCursor = dynamic(() => import('@/components/react-bits/TargetCursor'), { ssr: false })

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
