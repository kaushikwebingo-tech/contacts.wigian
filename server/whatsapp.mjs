import { HttpError } from './http.mjs';

const templateDefault = 'Hi {name}, this is {sender} from Webingo. It was great meeting you at the event.';

function secureUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // A missing or invalid link keeps live sending unavailable.
  }
  return '';
}

function buttonValues(raw) {
  if (!raw) return [];
  try {
    const values = JSON.parse(raw);
    if (Array.isArray(values) && values.length <= 2 &&
      values.every(value => typeof value === 'string' && value && value.length <= 2000)) return values;
  } catch {
    // Check the deployment environment when enabling the approved template.
  }
  return null;
}

export function createMessenger(production, { env = process.env, fetcher = fetch } = {}) {
  const live = production || env.WA_PREVIEW === '1';
  const template = env.WA_TEMPLATE_NAME?.trim();
  const token = env.WA_AUTH_TOKEN?.trim();
  const origin = env.WA_ORIGIN_WEBSITE?.trim();
  const language = env.WA_LANGUAGE?.trim() || 'en';
  const values = buttonValues(env.WA_BUTTON_VALUES);
  const calendly = secureUrl(env.CALENDLY_URL) || secureUrl(values?.[0]);
  const download = secureUrl(env.BROWSER_DOWNLOAD_URL) || secureUrl(values?.[1]);
  const rawMedia = env.WA_MEDIA_URL?.trim() || '';
  const mediaUrl = rawMedia ? secureUrl(rawMedia) : '';
  const mediaValid = !rawMedia || Boolean(mediaUrl);
  const greeting = live ? env.WA_GREETING?.trim() || templateDefault : templateDefault;
  const ready = !live || Boolean(template && token && origin && calendly && download && values && mediaValid &&
    greeting.includes('{name}') && greeting.includes('{sender}'));
  const info = {
    ready, live, greeting,
    calendly: live && ready ? calendly : '',
    download: live && ready ? download : ''
  };

  async function send({ name, senderName, phone }) {
    if (!live) return 'accepted';
    try {
      const response = await fetcher('https://api.11za.in/apis/template/sendTemplate', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sendto: phone.slice(1), authToken: token, originWebsite: origin, language,
          templateName: template, name, data: [name, senderName],
          ...(values.length ? { buttonValue: values.length === 1 ? values[0] : values } : {}),
          ...(mediaUrl ? { myfile: mediaUrl } : {})
        })
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.IsSuccess === true && Number(result.Status) === 200) return 'accepted';
      if (response.status < 500 && result?.IsSuccess === false &&
        (Number(result.Status) >= 400 || response.status >= 400)) return 'rejected';
      return 'uncertain';
    } catch {
      return 'uncertain';
    }
  }

  return { info, send, template: live ? template : 'webingo_event_demo' };
}

export async function sendContactMessage({ staff, business, store, messenger, body }) {
  if (!messenger.info.ready) throw new HttpError(503, 'The WhatsApp template is not configured yet.');
  if (body.consent !== true) throw new HttpError(422, 'Confirm the recipient agreed to the WhatsApp follow-up.');
  if (typeof body.id !== 'string' || typeof body.phone !== 'string' || !/^\+[1-9]\d{6,14}$/.test(body.phone)) {
    throw new HttpError(422, 'Choose a valid mobile number on this contact.');
  }
  const contact = await business.get(staff, body.id);
  if (!contact) throw new HttpError(404, 'This attendee could not be found.');
  if (!contact.phones.some(phone => phone.type === 'mobile' && phone.e164 === body.phone)) {
    throw new HttpError(422, 'Choose a valid mobile number on this contact.');
  }
  const senderName = staff.name?.trim();
  if (!senderName) throw new HttpError(422, 'Add a name to your staff profile before sending.');
  const messageKey = [staff.id, body.id, body.phone, messenger.template];
  const claim = store.beginMessage(...messageKey);
  if (claim === 'accepted') return { state: 'accepted', duplicate: true };
  if (claim === 'pending') throw new HttpError(409, 'A request is already in progress. Check again shortly.', 'send_pending');
  if (claim === 'uncertain') throw new HttpError(409, '11za did not confirm the request. Check the 11za log before sending again.', 'send_uncertain');
  const state = await messenger.send({ name: contact.name, senderName, phone: body.phone });
  store.finishMessage(...messageKey, state);
  if (state === 'rejected') throw new HttpError(502, '11za rejected the request. Check the template or recipient and try again.', 'send_rejected');
  if (state === 'uncertain') throw new HttpError(502, '11za did not confirm the request. Check the 11za log before sending again.', 'send_uncertain');
  return { state };
}
