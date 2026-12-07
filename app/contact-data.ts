export const contactTopics = ['Site', 'Sistema', 'Suporte', 'Ainda estou decidindo'] as const
export type ContactTopic = (typeof contactTopics)[number]

export const salociEmail = process.env.NEXT_PUBLIC_SALOCI_EMAIL_URL || "contato@saloci.com.br"
export const salociInstagram = process.env.NEXT_PUBLIC_SALOCI_INSTAGRAM_URL || "https://www.instagram.com/saloci.tech"
export const salociLinkedIn = process.env.NEXT_PUBLIC_SALOCI_LINKEDIN_URL || "https://www.linkedin.com/company/saloci"
export const salociWhatsApp = process.env.NEXT_PUBLIC_SALOCI_WHATSAPP_URL || "https://wa.me/5514991459254"
