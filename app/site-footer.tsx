import { salociEmail, salociWhatsApp } from './contact-data'
import { RollingLabel } from "./ui/rolling-label";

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
    url: process.env.NEXT_PUBLIC_SALOCI_INSTAGRAM_URL,
    size: 20,
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    url: process.env.NEXT_PUBLIC_SALOCI_LINKEDIN_URL,
    size: 20,
  },
  {
    id: "mail",
    label: "E-mail",
    url: process.env.NEXT_PUBLIC_SALOCI_EMAIL
      ? "mailto:" + process.env.NEXT_PUBLIC_SALOCI_EMAIL
      : undefined,
    size: 20,
  },
];

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="saloci-footer">
        <div className="footer-lead">
          <p>
            A <strong>Saloci</strong> cria sites e sistemas para pequenos
            negócios e ajuda a manter a operação funcionando.
          </p>
          <nav className="footer-nav" aria-labelledby="footer-links">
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
            className="figma-hero-cta footer-cta rolling-label-trigger"
            data-cursor-exempt
            href="#contato"
          >
            <span className="figma-hero-cta-face">
              <RollingLabel>Iniciar projeto</RollingLabel>
              <img
                className="figma-hero-cta-arrow"
                src="/figma-hero/arrow.svg"
                width={20}
                height={20}
                alt=""
              />
            </span>
          </a>
          <ul className="footer-socials" aria-label="Canais da Saloci">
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
          className="footer-signature"
          role="img"
          aria-label="Saloci — Web design e tecnologia"
        >
          <img
            className="footer-signature-symbol"
            src="/footer-images/symbol.svg"
            width={284}
            height={306}
            alt=""
          />
          <img
            className="footer-signature-wordmark"
            src="/footer-images/wordmark.svg"
            width={1061}
            height={261}
            alt=""
          />
          <img
            className="footer-signature-descriptor"
            src="/footer-images/descriptor.svg"
            width={688}
            height={58}
            alt=""
          />
        </div>
        <div className="footer-bottom">
          <small>
            <strong>© 2026 Saloci.</strong> Todos os direitos reservados.
          </small>
          <a className="footer-top rolling-label-trigger" href="#inicio">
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

