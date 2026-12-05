import { RollingLabel } from './ui/rolling-label'
import { ArrowIcon } from './ui/arrow-icon'
import { projects, projectImage } from './project-data'
import { ProjectCarousel } from './site-motion'

export function ProjectExamples() {
  return (
    <section className="portfolio" id="projetos" aria-labelledby="projects-title">
      <div className="section-shell">
        <h2 className="section-heading" id="projects-title">Projetos <em>selecionados.</em></h2>
        <p className="section-description">De vitrines digitais a sistemas que organizam a operação comercial.</p>
      </div>
      <ProjectCarousel />
      <div className="section-shell portfolio-details">
        <div className="portfolio-grid">
          {projects.map(({ id, name, category, description, highlights, url }) => (
            <article className="portfolio-card" id={id} key={id} tabIndex={-1}>
              <img src={projectImage(id)} alt={'Prévia de ' + name} width={800} height={520} loading="lazy" decoding="async" />
              <div className="portfolio-copy">
                <p className="portfolio-category">{category}</p>
                <h3>{name}</h3>
                <p>{description}</p>
                <p className="portfolio-highlights">{highlights}</p>
                {url && <a className="section-link portfolio-target rolling-label-trigger" href={url}><RollingLabel>Abrir projeto</RollingLabel> <ArrowIcon /><span className="sr-only"> {name}</span></a>}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  )
}



