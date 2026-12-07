import { AboutWall, Relight } from './about-motion'

export function About() {
  return (
    <section className="about" id="sobre" aria-labelledby="about-title">
      <div className="section-shell about-layout">
        <div>
          <p className="section-label">Sobre a Saloci</p>
          <h2 className="section-heading" id="about-title">A luz volta<br /> <Relight /></h2>
        </div>
        <div className="about-copy">
          <p>A Saloci nasceu para ajudar pequenos negócios a colocar seu trabalho na internet e manter o atendimento funcionando.</p>
          <p>Quando algo para de funcionar, a gente entende onde está o problema, explica o próximo passo e confere com você se tudo voltou a funcionar.</p>
          <p>O nome vem de Nicolas, lido de trás para frente e encurtado. A inspiração foi Sualocin, uma estrela que também recebeu um nome invertido.</p>
        </div>
      </div>
      <AboutWall />
    </section>
  )
}



