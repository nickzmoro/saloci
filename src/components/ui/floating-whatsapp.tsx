import { salociWhatsApp } from '@/lib/contact-data'

export function FloatingWhatsApp() {
  return (
    <a
      aria-label="Falar com a Saloci pelo WhatsApp (abre em nova aba)"
      href={salociWhatsApp}
      target="_blank"
      rel="noopener noreferrer"
      data-cursor-exempt
      className="group fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-16 grid size-12 place-items-center rounded-full border border-white/25 bg-[var(--night)]/85 shadow-sm backdrop-blur-sm hover:border-[var(--lime)] hover:bg-[var(--lime)] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--lime)]"
    >
      <img src="/footer-images/whatsapp.svg" width={22} height={22} alt="" className="group-hover:brightness-0" />
    </a>
  )
}
