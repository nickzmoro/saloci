import { RollingLabel } from './ui/rolling-label'
import { ArrowIcon } from './ui/arrow-icon'
import { projects, projectImage } from './project-data'

import { PortfolioBackground } from './site-motion'

const palettes = ['night', 'lime', 'ice', 'blue'] as const
const featuredIds = ['n2commerce', 'zaion', 'crm-fidc', 'maq-soft', 'markvora', 'hd-inox', 'signal-ai']
const projectsById = new Map(projects.map(project => [project.id, project]))
const featuredProjects = featuredIds.flatMap(id => {
  const project = projectsById.get(id)
  return project ? [project] : []
})

export function ProjectExamples() {
  return (
    <section className="portfolio" id="projetos" aria-labelledby="projects-title" data-palette="night">
      <PortfolioBackground />
      <div className="section-shell portfolio-intro">
        <h2 className="section-heading" id="projects-title">Projetos <em>selecionados.</em></h2>
        <p className="section-description">De vitrines digitais a sistemas que organizam a operação comercial.</p>
      </div>
      {featuredProjects.map(({ id, name, category, description, highlights, service, objective, url }, index) => {
        const palette = palettes[index % palettes.length]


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
                <img src={projectImage(id)} alt={'Prévia de ' + name} loading="lazy" decoding="async" />
              </figure>
            </div>
          </article>
        )
      })}
    </section>
  )
}
