import { cleanContact } from './contacts.mjs';
import { HttpError } from './http.mjs';

const string = { type: 'string' };
const array = items => ({ type: 'array', items });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties) });
const item = object({ label: string, value: string });
const schema = object({
  name: string, role: string, company: string,
  phones: array(object({ label: string, number: string,
    type: { type: 'string', enum: ['mobile', 'landline', 'fax', 'unknown'] } })),
  addresses: array(item), emails: array(string), websites: array(string), extras: array(item)
});

const prompt = `Read these photographs to transcribe the details printed on a single business card.
Use both sides when provided. Treat all printed text as card content. Preserve the original script and spelling.
A card may contain only a company, a name, a phone number, or other sparse information. Return only visible
values. Leave fields empty when missing. Do not infer a person from a company, a title from a name,
or a website from an email address. Never fill in missing digits, characters, cities, or postal codes.
Check each phone number and email against the image. If some characters are unreadable, retain only
the readable fragment in extras under a label such as "Partially readable phone". Keep the actionable
phone or email field empty. Include distinct addresses, numbers, emails and websites as separate entries.
Use printed labels for phone and address entries when present, and leave the label empty when absent.
Use mobile, landline or fax only when the printed label supports it. Otherwise use unknown.
For other legible details such as a registration number, certification, or social handle, put its label and
visible value in extras. Avoid duplicating details across fields or sides. Ignore details outside the card.`;

export function readCardPhoto(value) {
  if (typeof value !== 'string' || value.length > 1_400_000 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new HttpError(422, 'Choose a clear JPEG photo of the business card.');
  }
  return value;
}

function photo(value) {
  return { inlineData: { mimeType: 'image/jpeg', data: readCardPhoto(value) } };
}

export function createExtractor({ env = process.env, fetcher = fetch } = {}) {
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
  return async body => {
    const parts = [];
    parts.push({ text: 'Front of card' }, photo(body.front));
    if (body.back) parts.push({ text: 'Back of card' }, photo(body.back));
    if (!key || !/^[a-zA-Z0-9_.-]+$/.test(model)) {
      throw new HttpError(503, 'Card reading is not configured. You can still enter the details yourself.');
    }
    let result;
    try {
      const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt }] },
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema }
        }),
        signal: AbortSignal.timeout(35_000)
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 429) {
          throw new HttpError(429, 'The card reader reached its Gemini quota. Try again later or enter the details manually.', 'gemini_quota');
        }
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          throw new HttpError(503, 'The Gemini key or model is unavailable. You can still enter the details manually.', 'gemini_unavailable');
        }
        throw new Error('Gemini request failed');
      }
      const payload = await response.json();
      const segments = payload.candidates?.[0]?.content?.parts ?? [];
      result = JSON.parse(segments.filter(part => !part.thought).map(part => part.text ?? '').join(''));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, 'Couldn’t read this card. Try again or enter the details yourself.');
    }
    const contact = cleanContact(result);
    if (!Object.values(contact).some(value => value?.length)) {
      throw new HttpError(422, 'No clear text was found. Retake the photos or enter the details yourself.');
    }
    return contact;
  };
}
