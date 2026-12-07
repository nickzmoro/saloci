import { RollingLabel } from '@/components/ui/rolling-label'

const questions = [
  ['Quanto custa e quanto tempo leva criar um site ou sistema?', 'O orçamento e o prazo dependem das páginas, dos recursos, das integrações e do material que já existe. Depois de conversar sobre o projeto, definimos o escopo, a estimativa e os custos recorrentes que precisam ser considerados.'],
  ['O que preciso para começar meu primeiro site?', 'Conte o que seu negócio oferece, quem você atende e o que gostaria que a pessoa fizesse no site, como pedir um orçamento ou fazer um pedido. Se já tiver logo, fotos, textos ou referências, pode enviar junto.'],
  ['Qual é a diferença entre site institucional, landing page e loja online?', 'O site institucional apresenta a empresa e seus serviços. A landing page concentra a atenção em uma ação, como pedir um orçamento. A loja online organiza produtos e pedidos e pode incluir pagamento e cálculo de frete.'],
  ['Já tenho um site. Dá para melhorar o que existe?', 'Sim. Primeiro avaliamos a plataforma, os acessos e o que está dificultando a navegação ou o atendimento. Assim dá para decidir se vale ajustar páginas específicas ou refazer parte da estrutura.'],
  ['Como ficam o domínio e a hospedagem?', 'O domínio é o endereço do site, e a hospedagem mantém o site no ar. Se você já usa esses serviços, avaliamos se podem ser reaproveitados. A contratação, a titularidade e os custos recorrentes são alinhados no orçamento.'],
  ['O site funciona no celular e pode aparecer no Google?', 'A criação considera celular e desktop. Títulos, conteúdo e estrutura das páginas ajudam os buscadores a entender o site. A posição no Google depende também de fatores como concorrência e relevância do conteúdo.'],
  ['Quando vale a pena criar um sistema?', 'Quando uma tarefa frequente depende de planilhas, papel ou ferramentas que não conversam entre si. Um bom começo é escolher uma rotina que toma tempo ou gera retrabalho, como acompanhar pedidos ou registrar visitas.'],
  ['O sistema pode se integrar às ferramentas que já uso?', 'Depende do que a ferramenta permite acessar e do seu plano. Avaliamos a documentação, as permissões e os custos da integração antes de incluí-la no escopo.'],
  ['Meu site ou sistema parou. O que devo enviar?', 'Informe o endereço ou a tela afetada, o que você estava tentando fazer e quando o problema começou. Uma captura ajuda, desde que você oculte senhas e dados de clientes.'],
  ['Qual é a diferença entre suporte pontual e manutenção contínua?', 'O suporte pontual trata uma falha ou alteração específica. A manutenção contínua reúne atividades combinadas, como revisar atualizações, acompanhar integrações e verificar backups. A frequência e o atendimento dependem do escopo acordado.'],
] as const

export function Questions() {
  return (
    <section className="questions" id="duvidas" aria-labelledby="questions-title">
      <div className="questions-inner">
        <div className="questions-sidebar">
          <div className="questions-intro">
            <h2 data-scroll-reveal id="questions-title">Dúvidas <em>frequentes.</em></h2>
            <p data-scroll-reveal>Sobre criar, melhorar e manter seu site ou sistema.</p>
          </div>
          <div className="questions-contact [margin-top:1.65rem] flex flex-wrap items-center [gap:0.85rem_1.1rem]">
            <p>Ainda tem alguma dúvida?</p>
            <a data-scroll-reveal className="primary-cta questions-cta rolling-label-trigger" data-cursor-exempt href="#contato">
              <span className="primary-cta-face">
                <RollingLabel>Fale com a Saloci</RollingLabel>
                <img className="primary-cta-arrow" src="/hero/arrow.svg" width={20} height={20} alt="" />
              </span>
            </a>
          </div>
        </div>
        <div className="questions-content">
          <div className="questions-list grid [gap:0.7rem]">
            {questions.map(([question, answer]) => (
              <details data-scroll-reveal key={question} className="question" name="saloci-faq">
                <summary className="rolling-label-trigger">
                  <RollingLabel>{question}</RollingLabel>
                  <svg className="question-icon flex-none [color:var(--lime)]" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
                    <path d="M5 12h14" />
                    <path className="question-icon-vertical" d="M12 5v14" />
                  </svg>
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}



