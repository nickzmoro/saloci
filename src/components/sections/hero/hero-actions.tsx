'use client'

import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, DialogClose } from '@/components/ui/dialog'
import { ContactLink } from '@/components/ui/contact-link'

const paths = [
  {
    action: 'Criar ou melhorar meu site',
    label: 'Meu site',
    route: 'sites',
    title: 'Vamos falar do seu site',
    description: 'O que você quer que o cliente encontre ou consiga fazer no seu site? Se já tem um, vale trazer o endereço e o que gostaria de melhorar.',
  },
  {
    action: 'Resolver uma falha',
    label: 'Meu sistema',
    route: 'support',
    title: 'Vamos entender o que parou',
    description: 'Anote o que você tentou fazer, o que aconteceu e se apareceu alguma mensagem de erro. Isso ajuda a localizar a falha.',
  },
]

export function HeroActions({ routes = false }: { routes?: boolean }) {
  return (
    <div className={routes ? "scene-paths" : "hero-actions"}>
      {paths.map(({ action, label, route, title, description }, index) => (
        <Dialog key={action}>
          <DialogTrigger asChild>
            <button className={routes ? 'scene-path signal-button' : `hero-action signal-button ${index === 0 ? 'hero-action-primary' : 'hero-action-secondary'}`} data-path={routes ? route : undefined} aria-label={routes ? action : undefined} type="button">
              {routes ? <span className="scene-path-label"><strong>{label}</strong><span>{action}</span></span> : action}
              <span className="signal-arrow" aria-hidden="true">↗</span>
            </button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
            <DialogClose asChild>
              <ContactLink className="hero-dialog-contact signal-button" topic={route === 'sites' ? 'Site' : 'Suporte'}>
                Preparar mensagem <span className="signal-arrow" aria-hidden="true">↗</span>
              </ContactLink>
            </DialogClose>
          </DialogContent>
        </Dialog>
      ))}
    </div>
  )
}




