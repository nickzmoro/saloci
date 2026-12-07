'use client'

import { RollingLabel } from '@/components/ui/rolling-label'
import * as Primitive from '@radix-ui/react-dialog'
import type { ComponentProps } from 'react'

export const Dialog = Primitive.Root
export const DialogTrigger = Primitive.Trigger
export const DialogClose = Primitive.Close
export const DialogTitle = Primitive.Title
export const DialogDescription = Primitive.Description

export function DialogContent({ children, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="hero-dialog-overlay" />
      <Primitive.Content className="hero-dialog-content" {...props}>
        {children}
        <Primitive.Close className="hero-dialog-close rolling-label-trigger" type="button"><RollingLabel>Fechar</RollingLabel></Primitive.Close>
      </Primitive.Content>
    </Primitive.Portal>
  )
}



