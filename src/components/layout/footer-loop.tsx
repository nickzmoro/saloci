'use client'

import dynamic from 'next/dynamic'
import { useVisibleMotion } from '@/hooks/use-visible-motion'

const TextLoop = dynamic(() => import('@/components/react-bits/TextLoop'), { ssr: false })

export function FooterLoop() {
  const { ref, active } = useVisibleMotion()
  return (
    <div className="footer-loop" ref={ref} aria-hidden="true">
      {active && <TextLoop text="Sites • Sistemas • Suporte" shape="line" speed={28} fontSize={30} letterSpacing={2} color="#ccff33" draggable={false} scrollBoost={0} />}
    </div>
  )
}
