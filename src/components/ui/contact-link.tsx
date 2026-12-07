'use client'

import type { ComponentProps } from 'react'

import type { ContactTopic } from '@/lib/contact-data'
export { contactTopics, type ContactTopic } from '@/lib/contact-data'
export const contactTopicEvent = 'saloci:contact-topic'

export function ContactLink({ topic, ...props }: Omit<ComponentProps<'a'>, 'href'> & { topic: ContactTopic }) {
  return (
    <a
      {...props}
      href="#contato"
      onClick={(event) => {
        props.onClick?.(event)
        if (!event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
          window.dispatchEvent(new CustomEvent<ContactTopic>(contactTopicEvent, { detail: topic }))
        }
      }}
    />
  )
}


