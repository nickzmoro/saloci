import { getCountries, getCountryCallingCode } from 'libphonenumber-js'
import { ContactForm } from './contact-form'

const countryNames = new Intl.DisplayNames(['pt-BR'], { type: 'region' })
const countries = getCountries().map(code => ({
  code,
  label: countryNames.of(code) ?? code,
  dial: getCountryCallingCode(code),
})).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))

export function Contact() {
  return <ContactForm countries={countries} />
}
