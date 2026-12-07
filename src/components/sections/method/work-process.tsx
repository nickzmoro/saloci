const steps = [
  {
    title: 'Entender o que você precisa',
    description: 'Conversamos sobre seu negócio e o que seus clientes precisam fazer. Se algo parou de funcionar, começamos pelo momento em que a falha aparece.',
  },
  {
    title: 'Combinar o que vamos fazer',
    description: 'Definimos o que entra no trabalho, qual é o próximo passo e quando você terá um retorno.',
  },
  {
    title: 'Testar antes de concluir',
    description: 'Conferimos a entrega com você e explicamos o que mudou, para que possa voltar a atender seus clientes ou cuidar do seu site.',
  },
]

export function WorkProcess() {
  return (
    <section className="work-process light-section" id="processo" aria-labelledby="process-title">
      <div className="work-process-inner">
        <h2 data-scroll-reveal id="process-title">Como trabalhamos</h2>
        <ol className="work-process-steps grid [grid-template-columns:repeat(3,_minmax(0,_1fr))] [gap:clamp(1.3rem,_4vw,_4rem)] m-0 p-0 list-none">
          {steps.map(({ title, description }, index) => (
            <li data-scroll-reveal key={title} className="border-t border-[#11132f35] pt-[1.2rem]">
              <span className="work-process-number block text-[var(--blue)] [letter-spacing:0.12em] [font-weight:650]" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <h3>{title}</h3>
              <p className="text-[#3b4064]">{description}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}



