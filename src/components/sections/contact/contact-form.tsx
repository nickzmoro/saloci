'use client'

import type { CountryCode } from 'libphonenumber-js'
import { salociWhatsApp } from '@/lib/contact-data'
import { RollingLabel } from '@/components/ui/rolling-label'
import { ArrowIcon } from '@/components/ui/arrow-icon'
import { useEffect, useState, type FormEvent } from 'react'
import { contactTopicEvent, contactTopics, type ContactTopic } from '@/components/ui/contact-link'

type PhoneTools = typeof import('libphonenumber-js')
let phoneRequest: Promise<PhoneTools> | undefined

function loadPhoneTools() {
  phoneRequest ??= import('libphonenumber-js').catch(error => {
    phoneRequest = undefined
    throw error
  })
  return phoneRequest
}

export function ContactForm({ countries }: { countries: { code: CountryCode; label: string; dial: string }[] }) {
  const [topic, setTopic] = useState<ContactTopic>(contactTopics[3])
  const [country, setCountry] = useState<CountryCode>('BR')
  const [phone, setPhone] = useState('')
  const [pending, setPending] = useState(false)
  const [whatsAppUrl, setWhatsAppUrl] = useState('')
  const [status, setStatus] = useState('')
  const [phoneTools, setPhoneTools] = useState<PhoneTools>()
  const dialCode = countries.find(item => item.code === country)?.dial ?? ''

  function preloadPhoneTools() {
    void loadPhoneTools().then(setPhoneTools, () => {})
  }

  useEffect(() => {
    if (phoneTools) {
      setPhone(value => new phoneTools.AsYouType(country).input(value))
    }
  }, [country, phoneTools])

  useEffect(() => {
    const contact = document.getElementById('contato')
    if (!contact) return

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void import('flag-icons/css/flag-icons.min.css').catch(() => {})
      preloadPhoneTools()
    }, { rootMargin: '400px 0px' })

    observer.observe(contact)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    function selectTopic(event: Event) {
      const next = (event as CustomEvent<ContactTopic>).detail
      if (contactTopics.includes(next)) setTopic(next)
    }
    window.addEventListener(contactTopicEvent, selectTopic)
    return () => window.removeEventListener(contactTopicEvent, selectTopic)
  }, [])

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return

    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name') ?? '').trim()
    const description = String(fields.get('description') ?? '').trim()
    if (!phoneTools) {
      preloadPhoneTools()
      setStatus('Aguarde a validação do telefone e tente novamente.')
      return
    }
    const number = phoneTools.parsePhoneNumberFromString(phone, { defaultCountry: country, extract: false })
    if (!name || !description || !number?.isPossible()) {
      setStatus('Preencha seu nome, um telefone válido e a mensagem.')
      return
    }

    const text = ['Olá, Saloci! Meu nome é ' + name + '.', 'Telefone: ' + number.formatInternational(), 'Assunto: ' + topic, '', description].join('\n')
    const url = salociWhatsApp + '?text=' + encodeURIComponent(text)
    setWhatsAppUrl(url)
    setStatus('')
    setPending(true)

    const email = fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({ name, topic, description, phone: number.number, company: fields.get('company') }),
    })
    window.open(url, '_blank', 'noopener,noreferrer')

    try {
      const response = await email
      setStatus(response.ok
        ? 'Dados encaminhados à Saloci. Você também pode concluir a conversa no WhatsApp.'
        : 'O contato por e-mail está indisponível agora. Você pode concluir a conversa pelo WhatsApp.')
    } catch {
      setStatus('O contato por e-mail está indisponível agora. Você pode concluir a conversa pelo WhatsApp.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="contact light-section" id="contato" aria-labelledby="contact-title">
      <div className="section-shell contact-layout">
        <div>
          <p className="section-label">Contato</p>
          <h2 data-scroll-reveal className="section-heading" id="contact-title">Conte o que <em>você precisa.</em></h2>
          <p data-scroll-reveal className="section-description">Prepare uma mensagem com o que você quer criar, melhorar ou corrigir.</p>
        </div>
        <form className="contact-form" onFocus={preloadPhoneTools} onSubmit={prepare}>
          <header data-scroll-reveal className="contact-form-heading [padding-bottom:1.1rem]">
            <h3>Prepare sua mensagem</h3>
            <p>Conte um pouco sobre o que você tem em mente.</p>
          </header>
          <div className="contact-field-row">
            <div className="contact-field grid [align-content:start] [min-width:0] [gap:0.45rem]">
              <label htmlFor="contact-name">Seu nome</label>
              <input id="contact-name" name="name" autoComplete="name" placeholder="Como podemos chamar você?" required maxLength={100} />
            </div>
            <div className="contact-field grid [align-content:start] [min-width:0] [gap:0.45rem]">
              <label htmlFor="contact-topic">Assunto</label>
              <select id="contact-topic" value={topic} onChange={(event) => setTopic(event.currentTarget.value as ContactTopic)}>
                {contactTopics.map(value => <option key={value}>{value}</option>)}
              </select>
            </div>
          </div>
          <div className="contact-field grid [align-content:start] [min-width:0] [gap:0.45rem]">
            <label htmlFor="contact-phone">Telefone</label>
            <div className="contact-phone grid [grid-template-columns:auto_minmax(0,_1fr)] [gap:0.55rem]">
              <div className="contact-country">
                <span className={'fi fi-' + country.toLowerCase()} aria-hidden="true" />
                <span aria-hidden="true">+{dialCode}</span>
                <select aria-label="País e código do telefone" value={country} onChange={(event) => {
                  setCountry(event.currentTarget.value as CountryCode)
                  setPhone('')
                }}>
                  {countries.map(({ code, label, dial }) => <option key={code} value={code}>{label} (+{dial})</option>)}
                </select>
              </div>
              <input id="contact-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder={country === 'BR' ? '(14) 99999-9999' : 'Número com código de área'} value={phone} onChange={(event) => {
                const digits = event.currentTarget.value.replace(/\D/g, '').slice(0, 15 - dialCode.length)
                setPhone(phoneTools ? new phoneTools.AsYouType(country).input(digits) : digits)
              }} required />
            </div>
          </div>
          <div hidden><label>Empresa<input name="company" tabIndex={-1} autoComplete="off" /></label></div>
          <div className="contact-field grid [align-content:start] [min-width:0] [gap:0.45rem]">
            <label htmlFor="contact-description">O que você precisa?</label>
            <textarea id="contact-description" name="description" rows={5} required maxLength={1500} placeholder="Ex.: quero criar um site para mostrar meus serviços e receber pedidos de orçamento." />
          </div>
          <div className="contact-form-actions flex flex-wrap items-center [gap:1rem_1.15rem] [padding-top:1rem]">
            <button data-scroll-reveal className="primary-cta contact-submit rolling-label-trigger" data-cursor-exempt type="submit" disabled={pending}>
              <span className="primary-cta-face">
                <RollingLabel>Abrir WhatsApp</RollingLabel><ArrowIcon />
              </span>
            </button>
            <p className="contact-help">Ao continuar, seus dados também são encaminhados por e-mail à Saloci.</p>
          </div>
          <p className="contact-status" role="status">{status}</p>
          {whatsAppUrl && <a className="section-link rolling-label-trigger contact-reopen justify-self-start" href={whatsAppUrl} target="_blank" rel="noreferrer"><RollingLabel>Reabrir WhatsApp</RollingLabel><ArrowIcon /></a>}
        </form>
      </div>
    </section>
  )
}
