import { parsePhoneNumberFromString, isSupportedCountry } from 'libphonenumber-js/max';
import { HttpError } from './http.mjs';

export const defaultCountry = (process.env.DEFAULT_COUNTRY || 'IN').toUpperCase();
if (!isSupportedCountry(defaultCountry)) throw new Error('DEFAULT_COUNTRY must be a two-letter country code.');

function parseNumber(value) {
  return parsePhoneNumberFromString(value, { defaultCountry, extract: false });
}

export function signInPhone(value) {
  const parsed = parseNumber(text(value, 50));
  if (!parsed?.isValid() || parsed.ext || !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(parsed.getType())) {
    throw new HttpError(400, 'Enter a valid mobile number, including the country code for international numbers.');
  }
  return parsed.number;
}

function text(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function classifyPhone(row) {
  const label = text(row?.label, 80);
  const number = text(row?.number, 80);
  const declared = text(row?.type, 20);
  const parsed = parseNumber(number);
  const valid = parsed?.isValid();
  const metadata = valid && parsed.getType();
  let type = 'unknown';
  if (declared === 'fax' || (declared !== 'mobile' && declared !== 'landline' && /\bfax\b/i.test(label))) type = 'fax';
  else if (declared === 'landline' || metadata === 'FIXED_LINE' || parsed?.ext) type = 'landline';
  else if (metadata === 'MOBILE' || (metadata === 'FIXED_LINE_OR_MOBILE' &&
    (declared === 'mobile' || /mobile|whatsapp|cell/i.test(label)))) type = 'mobile';
  return { label, number, type, e164: valid ? parsed.number : '', extension: valid ? parsed.ext ?? '' : '' };
}

function entries(value, max, convert) {
  return Array.isArray(value) ? value.slice(0, max).map(convert) : [];
}

export function cleanContact(value, { requireName = false } = {}) {
  const input = value ?? {};
  const name = text(input.name, 160);
  if (requireName && !name) throw new HttpError(422, 'Enter the attendee’s name before saving.');
  const labeled = row => ({ label: text(row?.label, 80), value: text(row?.value, 500) });
  return {
    name, role: text(input.role, 160), company: text(input.company, 160),
    phones: entries(input.phones, 20, classifyPhone).filter(row => row.number),
    addresses: entries(input.addresses, 20, labeled).filter(row => row.value),
    emails: entries(input.emails, 20, row => text(row, 254)).filter(Boolean),
    websites: entries(input.websites, 20, row => text(row, 300)).filter(Boolean),
    extras: entries(input.extras, 30, labeled).filter(row => row.value),
    remark: text(input.remark, 2000)
  };
}

export const sampleCard = {
  name: 'Mira Sen', role: 'Creative Director', company: 'Paper & Pine Studio',
  phones: [
    { label: 'Mobile', number: '+91 98765 01040', type: 'mobile' },
    { label: 'Studio', number: '+91 33 4000 1040', type: 'landline' },
    { label: 'Alternate', number: '+91 98100 01040', type: 'mobile' }
  ],
  addresses: [
    { label: 'Studio', value: '24 Camac Street, Kolkata 700016' },
    { label: 'Office', value: '18 Park Street, Kolkata 700016' }
  ],
  emails: ['mira@example.com'], websites: ['paperandpine.example'],
  extras: [{ label: 'Instagram', value: '@paperandpine' }]
};

export const demoContacts = [
  ['Ananya Rao', 'Founder', 'Form & Field', '+91 98765 01021'],
  ['Vikram Mehta', 'Partnerships Lead', 'Northstar Ventures', '+91 98100 01022'],
  ['Sana Kapoor', 'Brand Strategist', 'Goodkind Studio', '+91 98765 01023'],
  ['Arjun Das', 'Co-founder', 'Offscript Labs', '+91 33 4000 1024']
].map(([name, role, company, number]) => cleanContact({
  name, role, company, phones: [{ label: role === 'Co-founder' ? 'Office' : 'Mobile', number }]
}));
