import { salociEmail, salociInstagram, salociLinkedIn, salociWhatsApp } from '@/lib/contact-data'
import { RollingLabel } from "@/components/ui/rolling-label";

const links = [
  ["Dúvidas", "#duvidas"],
  ["Serviços", "#servicos"],
  ["Projetos", "#projetos"],
  ["Método", "#processo"],
  ["Sobre", "#sobre"],
] as const;

const channels = [
  {
    id: "whatsapp",
    label: "WhatsApp",
    url: salociWhatsApp,
    size: 22,
  },
  {
    id: "instagram",
    label: "Instagram",
    url: salociInstagram,
    size: 20,
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    url: salociLinkedIn,
    size: 20,
  },
  {
    id: "mail",
    label: "E-mail",
    url: "mailto:" + (process.env.NEXT_PUBLIC_SALOCI_EMAIL || salociEmail),
    size: 20,
  },
];

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="saloci-footer">
        <div className="footer-lead">
          <p data-scroll-reveal>
            A <strong>Saloci</strong> cria sites e sistemas para pequenos
            negócios e ajuda a manter a operação funcionando.
          </p>
          <nav data-scroll-reveal className="footer-nav" aria-labelledby="footer-links">
            <h2 id="footer-links">
              <img
                src="/footer-images/quick-line.svg"
                width={43}
                height={6}
                alt=""
              />
              Links rápidos
            </h2>
            <ul>
              {links.map(([label, href]) => (
                <li key={href}>
                  <a className="rolling-label-trigger" href={href}>
                    <RollingLabel>{label}</RollingLabel>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="footer-actions">
          <a
            data-scroll-reveal
            className="primary-cta footer-cta rolling-label-trigger"
            data-cursor-exempt
            href="#contato"
          >
            <span className="primary-cta-face">
              <RollingLabel>Iniciar projeto</RollingLabel>
              <img
                className="primary-cta-arrow"
                src="/hero/arrow.svg"
                width={20}
                height={20}
                alt=""
              />
            </span>
          </a>
          <ul data-scroll-reveal className="footer-socials flex flex-wrap [gap:clamp(0.55rem,_0.73vw,_0.875rem)] m-0 p-0 list-none" aria-label="Canais da Saloci">
            {channels.map(({ id, label, url, size }) => {
              const className = "footer-social footer-social-" + id;
              const icon = (
                <img
                  src={"/footer-images/" + id + ".svg"}
                  width={size}
                  height={size}
                  alt=""
                />
              );
              return (
                <li key={id}>
                  {url ? (
                    <a className={className} href={url} aria-label={label}>
                      {icon}
                    </a>
                  ) : (
                    <span
                      className={className}
                      title={label + " · canal a configurar"}
                    >
                      {icon}
                      <span className="sr-only">{label} indisponível</span>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <div
          data-scroll-reveal
          className="footer-signature relative w-full [margin-top:clamp(3rem,_6.35vw,_7.65rem)]"
          role="img"
          aria-label="Saloci — Web design e tecnologia"
        >
          <img
            className="footer-signature-symbol [width:20.03%] [left:0] [top:0]"
            src="/footer-images/symbol.svg"
            width={284}
            height={306}
            alt=""
          />
          <img
            className="footer-signature-wordmark [width:74.74%] [right:0] [top:5.58%]"
            src="/footer-images/wordmark.svg"
            width={1061}
            height={261}
            alt=""
          />
          <img
            className="footer-signature-descriptor [width:48.42%] [left:38.42%] [top:85.5%] [transform:scaleY(-1)]"
            src="/footer-images/descriptor.svg"
            width={688}
            height={58}
            alt=""
          />
        </div>
        <div data-scroll-reveal className="footer-bottom">
          <small>
            <strong>© 2026 Saloci.</strong> Todos os direitos reservados.
          </small>
          <a className="footer-top rolling-label-trigger whitespace-nowrap" href="#inicio">
            <RollingLabel>Voltar ao topo</RollingLabel>
            <img
              src="/footer-images/arrow-right.svg"
              width={19}
              height={19}
              alt=""
            />
          </a>
        </div>
      </div>
    </footer>
  );
}

