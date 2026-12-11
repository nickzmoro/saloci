'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import type { StaggeredMenuItem } from '@/components/react-bits/StaggeredMenu'

const StaggeredMenu = dynamic(() => import('@/components/react-bits/StaggeredMenu'), { ssr: false })

export function MobileNavigation({ items }: { items: StaggeredMenuItem[] }) {
  const [mobile, setMobile] = useState(false)

  useEffect(() => {
    const viewport = matchMedia('(max-width: 800px)')
    const update = () => setMobile(viewport.matches)
    update()
    viewport.addEventListener('change', update)
    return () => viewport.removeEventListener('change', update)
  }, [])

  return (
    <div className="mobile-navigation">
      {mobile && (
        <StaggeredMenu
          isFixed
          colors={['#3036b8', '#ccff33']}
          items={items}
          displaySocials={false}
          displayItemNumbering={false}
          changeMenuColorOnOpen={false}
          accentColor="#3036b8"
        />
      )}
    </div>
  )
}
