import { getImageProps, type ImageProps } from 'next/image'
import { RollingLabel } from '@/components/ui/rolling-label'
import { ArrowIcon } from '@/components/ui/arrow-icon'
import { projects } from '@/components/sections/projects/project-data'

import { PortfolioBackground } from './portfolio-background'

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

function ProjectImage(image: ImageProps) {
  const { props } = getImageProps(image)
  return <img {...props} />
}

export function ProjectExamples() {
  return (
    <section className="portfolio" id="projetos" aria-labelledby="projects-title" data-palette="night">
      <PortfolioBackground />
      <div className="section-shell portfolio-intro [padding-block:clamp(4rem,_9vw,_8rem)]">
        <h2 data-scroll-reveal className="section-heading" id="projects-title">Projetos <em>selecionados.</em></h2>
        <p data-scroll-reveal className="section-description">De vitrines digitais a sistemas que organizam a operação comercial.</p>
      </div>
      {featuredProjects.map(({ id, name, category, description, highlights, service, objective, url, height }, index) => {
        const palette = palettes[index % palettes.length]
        const additionalScreen = additionalScreens[id]


        return (
          <article
            aria-labelledby={id + '-title'}
            className="portfolio-panel [scroll-margin-top:6rem]"
            data-palette={palette}
            id={id}
            key={id}
          >
            <div className="section-shell portfolio-panel-inner">
              <div className="portfolio-panel-copy [grid-area:copy] [min-width:0]">
                <p className="portfolio-panel-category [margin:0_0_1rem] uppercase [letter-spacing:0.12em]">{category}</p>
                <h3 data-scroll-reveal id={id + '-title'}>{name}</h3>
                <p data-scroll-reveal>{description}</p>
                <ul data-scroll-reveal className="portfolio-panel-highlights grid [gap:0.7rem] [margin:1.4rem_0_0] [padding:1.15rem_0_0] list-none [border-top:1px_solid_color-mix(in_srgb,_currentColor_26%,_transparent)] [font-size:clamp(1rem,_1.15vw,_1.125rem)]">
                  {highlights.split(' · ').map(detail => <li key={detail}>{detail}</li>)}
                </ul>
                {service && objective && (
                  <dl className="portfolio-panel-meta grid [grid-template-columns:repeat(2,_minmax(0,_1fr))] [gap:0.75rem_1.25rem] [border-top:1px_solid_color-mix(in_srgb,_currentColor_26%,_transparent)] [padding-top:1.05rem] [margin:1.25rem_0_0]">
                    <div><dt>Serviço</dt><dd>{service}</dd></div>
                    <div><dt>Objetivo</dt><dd>{objective}</dd></div>
                  </dl>
                )}
                {url ? (
                  <a data-scroll-reveal className="section-link portfolio-panel-link rolling-label-trigger" href={url}>
                    <RollingLabel>Abrir projeto</RollingLabel><ArrowIcon /><span className="sr-only"> {name}</span>
                  </a>
                ) : (
                  <button type="button" className="section-link portfolio-panel-link" disabled>
                    Abrir projeto <ArrowIcon />
                  </button>
                )}
              </div>
              <figure className="portfolio-panel-image [grid-area:image] m-0 grid content-start [gap:clamp(.55rem,_1.25vw,_.9rem)] min-w-0">
                <div className="portfolio-browser overflow-hidden [border-radius:clamp(.5rem,_1vw,_.8rem)]">
                  <div className="portfolio-browser-bar flex items-center [gap:.28rem] [height:clamp(.95rem,_1.7vw,_1.4rem)] [padding-inline:.65rem] [border-bottom:1px_solid_#ffffff22]" aria-hidden="true"><i /><i /><i /></div>
                  <ProjectImage src={'/projetos/vitrine/' + id + '.webp'} alt={'Captura de ' + name} width={1600} height={height} sizes="(max-width: 760px) 79vw, (max-width: 1600px) 42vw, 700px" loading="lazy" decoding="async" />
                </div>
                {additionalScreen && (
                  <div className="portfolio-browser portfolio-browser-detail overflow-hidden [border-radius:clamp(.5rem,_1vw,_.8rem)]">
                    <div className="portfolio-browser-bar flex items-center [gap:.28rem] [height:clamp(.95rem,_1.7vw,_1.4rem)] [padding-inline:.65rem] [border-bottom:1px_solid_#ffffff22]" aria-hidden="true"><i /><i /><i /></div>
                    <ProjectImage src={'/projetos/vitrine/' + additionalScreen.file + '.webp'} alt={additionalScreen.alt} width={1600} height={additionalScreen.height} sizes="(max-width: 760px) 72vw, (max-width: 1600px) 38vw, 635px" loading="lazy" decoding="async" />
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
