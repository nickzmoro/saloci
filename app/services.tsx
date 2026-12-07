import { RollingLabel } from './ui/rolling-label'
import { ContactLink, type ContactTopic } from './contact-link'

import { ArrowIcon } from './ui/arrow-icon'

export const services: { id: string; name: string; description: string; action: string; topic: ContactTopic }[] = [
  {
    id: 'sites',
    name: 'Criação de sites',
    description: 'Criamos sites institucionais e landing pages para apresentar seu negócio, divulgar serviços e facilitar pedidos de orçamento.',
    action: 'Conversar sobre meu site',
    topic: 'Site',
  },
  {
    id: 'sistemas',
    name: 'Sistemas sob medida',
    description: 'Desenvolvemos sistemas para organizar tarefas do dia a dia, como receber pedidos, acompanhar etapas e consultar dados da operação.',
    action: 'Conversar sobre meu sistema',
    topic: 'Sistema',
  },
  {
    id: 'suporte',
    name: 'Suporte técnico',
    description: 'Corrija problemas, atualize conteúdo e melhore formulários ou integrações do site ou sistema que você já usa.',
    action: 'Conversar sobre suporte',
    topic: 'Suporte',
  },
]

export function Services() {
  return (
    <section className="services light-section" id="servicos" aria-labelledby="services-title">
      <div className="section-shell">
        <h2 className="section-heading" id="services-title">O que a Saloci <em>faz.</em></h2>
        <div className="service-list">
          {services.map(({ id, name, description, action, topic }) => (
            <article className="service" id={id} key={id}>
              <img className="service-brand-icon" src={`/icones/${id}.svg`} width={44} height={44} alt="" loading="lazy" /><h3>{name}</h3>
              <p>{description}</p>
              <ContactLink topic={topic} className="section-link rolling-label-trigger"><RollingLabel>{action}</RollingLabel><ArrowIcon /></ContactLink>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}




