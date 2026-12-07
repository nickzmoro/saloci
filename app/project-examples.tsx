import { RollingLabel } from './ui/rolling-label'
import { ArrowIcon } from './ui/arrow-icon'
import { projects } from './project-data'

import { PortfolioBackground } from './site-motion'

const palettes = ['night', 'lime', 'ice', 'blue'] as const
const additionalScreens: Record<string, { file: string; alt: string; height: number }> = {
  n2commerce: { file: 'n2commerce-como-funciona', height: 793, alt: 'Etapas de criação da loja na N2 Commerce' },
  'maq-soft': { file: 'maq-soft-cardapio', height: 791, alt: 'Opções de sorvetes e reserva online da Maq Soft' },
  markvora: { file: 'markvora-resultados', height: 793, alt: 'Seção de resultados apresentada no site da Markvora' },
  'hd-inox': { file: 'hd-inox-painel', height: 787, alt: 'Painel administrativo da HD Inox com dados demonstrativos' },
  zaion: { file: 'zaion-painel', height: 794, alt: 'Painel interno da Zaion Creative com o agente, os próximos posts e o Brand Kit' },
  'crm-fidc': { file: 'crm-rotas', height: 793, alt: 'Tela completa de gerenciamento de visitas do CRM com a rota sugerida pela IA' },
}
const featuredScreens = [
  { id: 'n2commerce', height: 793 },
  { id: 'zaion', height: 793 },
  { id: 'crm-fidc', height: 795 },
  { id: 'maq-soft', height: 792 },
  { id: 'markvora', height: 792 },
  { id: 'hd-inox', height: 786 },
]
const projectsById = new Map(projects.map(project => [project.id, project]))
const featuredProjects = featuredScreens.flatMap(({ id, height }) => {
  const project = projectsById.get(id)
  return project ? [{ ...project, height }] : []
})

export function ProjectExamples() {
  return (
    <section className="portfolio" id="projetos" aria-labelledby="projects-title" data-palette="night">
      <PortfolioBackground />
      <div className="section-shell portfolio-intro">
        <h2 className="section-heading" id="projects-title">Projetos <em>selecionados.</em></h2>
        <p className="section-description">De vitrines digitais a sistemas que organizam a operação comercial.</p>
      </div>
      {featuredProjects.map(({ id, name, category, description, highlights, service, objective, url, height }, index) => {
        const palette = palettes[index % palettes.length]
        const additionalScreen = additionalScreens[id]


        return (
          <article
            aria-labelledby={id + '-title'}
            className="portfolio-panel"
            data-palette={palette}
            id={id}
            key={id}
          >
            <div className="section-shell portfolio-panel-inner">
              <div className="portfolio-panel-copy">
                <p className="portfolio-panel-category">{category}</p>
                <h3 id={id + '-title'}>{name}</h3>
                <p>{description}</p>
                <ul className="portfolio-panel-highlights">
                  {highlights.split(' · ').map(detail => <li key={detail}>{detail}</li>)}
                </ul>
                {service && objective && (
                  <dl className="portfolio-panel-meta">
                    <div><dt>Serviço</dt><dd>{service}</dd></div>
                    <div><dt>Objetivo</dt><dd>{objective}</dd></div>
                  </dl>
                )}
                {url ? (
                  <a className="section-link portfolio-panel-link rolling-label-trigger" href={url}>
                    <RollingLabel>Abrir projeto</RollingLabel><ArrowIcon /><span className="sr-only"> {name}</span>
                  </a>
                ) : (
                  <button type="button" className="section-link portfolio-panel-link" disabled>
                    Abrir projeto <ArrowIcon />
                  </button>
                )}
              </div>
              <figure className="portfolio-panel-image">
                <div className="portfolio-browser">
                  <div className="portfolio-browser-bar" aria-hidden="true"><i /><i /><i /></div>
                  <img src={'/projetos/vitrine/' + id + '.webp'} alt={'Captura de ' + name} width={1600} height={height} loading="lazy" decoding="async" />
                </div>
                {additionalScreen && (
                  <div className="portfolio-browser portfolio-browser-detail">
                    <div className="portfolio-browser-bar" aria-hidden="true"><i /><i /><i /></div>
                    <img src={'/projetos/vitrine/' + additionalScreen.file + '.webp'} alt={additionalScreen.alt} width={1600} height={additionalScreen.height} loading="lazy" decoding="async" />
                  </div>
                )}
              </figure>
            </div>
          </article>
        )
      })}
    </section>
  )
}
