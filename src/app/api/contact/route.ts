import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import { contactTopics, salociEmail } from '@/lib/contact-data'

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

  const variables: Record<string, string> = {
    NOME: escapeHtml(name),
    TELEFONE: phone.formatInternational(),
    ASSUNTO: escapeHtml(topic),
    MENSAGEM: escapeHtml(description),
    WHATSAPP_NUMERO: phone.number.slice(1),
  }

  try {
    const [template, logo] = await Promise.all([
      readFile(join(process.cwd(), 'docs/saloci-novo-contato.html'), 'utf8'),
      readFile(join(process.cwd(), 'public/saloci-logo.png')),
    ])
    const html = template.replace(/\{\{\{([A-Z_]+)\}\}\}/g, (_, key: string) => variables[key] ?? '')
    const result = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [salociEmail],
        subject: 'Novo contato pelo site — ' + topic,
        html,
        text: ['Nome: ' + name, 'Telefone: ' + phone.formatInternational(), 'Assunto: ' + topic, '', description, '', 'WhatsApp: https://wa.me/' + phone.number.slice(1)].join('\n'),
        attachments: [{
          filename: 'saloci-logo.png',
          content: logo.toString('base64'),
          content_type: 'image/png',
          content_id: 'saloci-logo',
        }],
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!result.ok) return Response.json({ error: 'O provedor de e-mail não aceitou a solicitação.' }, { status: 502 })
    return new Response(null, { status: 204 })
  } catch {
    return Response.json({ error: 'E-mail temporariamente indisponível.' }, { status: 502 })
  }
}
