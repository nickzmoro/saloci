import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { contactTopics, salociEmail } from '../../contact-data'

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: 'Origem inválida.' }, { status: 403 })
  }

  const raw = await request.text()
  if (raw.length > 10_000) return Response.json({ error: 'Mensagem muito longa.' }, { status: 413 })

  let data: Record<string, unknown>
  try {
    data = JSON.parse(raw)
    if (!data || typeof data !== 'object') throw new Error()
  } catch {
    return Response.json({ error: 'Dados inválidos.' }, { status: 400 })
  }
  if (data.company) return new Response(null, { status: 204 })

  const name = typeof data.name === 'string' ? data.name.trim() : ''
  const topic = contactTopics.find(option => option === data.topic)
  const description = typeof data.description === 'string' ? data.description.trim() : ''
  const phone = typeof data.phone === 'string' && /^\+\d{7,15}$/.test(data.phone)
    ? parsePhoneNumberFromString(data.phone) : undefined

  if (!name || name.length > 100 || !topic || !description || description.length > 1500 || !phone?.isPossible()) {
    return Response.json({ error: 'Revise os dados do formulário.' }, { status: 400 })
  }

  const key = process.env.RESEND_API_KEY
  const from = process.env.SALOCI_CONTACT_FROM
  const templateId = process.env.SALOCI_CONTACT_TEMPLATE_ID?.trim()
  const logoUrl = process.env.SALOCI_CONTACT_LOGO_URL?.trim() ?? ''
  const logo = URL.canParse(logoUrl) ? new URL(logoUrl) : undefined
  if (!key || !from) return Response.json({ error: 'E-mail indisponível.' }, { status: 503 })

  const variables = {
    NOME: escapeHtml(name),
    TELEFONE: phone.formatInternational(),
    ASSUNTO: escapeHtml(topic),
    MENSAGEM: escapeHtml(description),
    WHATSAPP_NUMERO: phone.number.slice(1),
    LOGO_URL: logo?.protocol === 'https:' ? escapeHtml(logo.href) : '',
  }
  const useTemplate = templateId && variables.LOGO_URL && Object.values(variables).every(value => value.length <= 2000)

  try {
    const result = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [salociEmail],
        subject: 'Novo contato pelo site — ' + topic,
        ...(useTemplate ? { template: { id: templateId, variables } } : { text: ['Nome: ' + name, 'Telefone: ' + phone.formatInternational(), 'Assunto: ' + topic, '', description].join('\n') }),
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!result.ok) return Response.json({ error: 'O provedor de e-mail não aceitou a solicitação.' }, { status: 502 })
    return new Response(null, { status: 204 })
  } catch {
    return Response.json({ error: 'E-mail temporariamente indisponível.' }, { status: 502 })
  }
}


