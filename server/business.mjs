import { cleanContact } from './contacts.mjs';
import { HttpError } from './http.mjs';

const demoStaff = new Map([
  ['+919876501000', 'Rishav Sadhu'],
  ['+919876501310', 'Meera Das']
]);

function invalidResponse() {
  return new HttpError(502, 'The event data service returned an invalid response.');
}

function normalizeRecord(item) {
  const nested = item?.contact && typeof item.contact === 'object' && !Array.isArray(item.contact) && item.name === undefined;
  const source = nested ? item.contact : item;
  if (typeof item?.id !== 'string' || !item.id || typeof source?.name !== 'string' || !source.name.trim() ||
      typeof item?.created !== 'string' || Number.isNaN(Date.parse(item.created))) throw invalidResponse();
  const mapped = {
    ...source,
    role: source.role ?? source.designation,
    phones: Array.isArray(source.phones) ? source.phones : source.phone ? [{ label: 'Mobile', number: source.phone, type: 'unknown' }] : [],
    emails: Array.isArray(source.emails) ? source.emails : source.email ? [source.email] : []
  };
  return { ...cleanContact(mapped), id: item.id, created: item.created, media: item.media ?? {} };
}

export function createRemoteBusinessApi({ env = process.env, fetcher = fetch } = {}) {
  const token = env.BUSINESS_API_TOKEN?.trim() || '';
  let base;
  try {
    base = new URL(env.BUSINESS_API_BASE_URL);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error();
    base.pathname = base.pathname.replace(/\/+$/, '') + '/';
  } catch {
    throw new Error('Set BUSINESS_API_BASE_URL to the HTTPS base URL of the business API.');
  }

  async function request(path, { query, body, key, profile = false, allowNotFound = false } = {}) {
    const url = new URL(path, base);
    if (query) url.search = new URLSearchParams(query);
    let response;
    try {
      response = await fetcher(url, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}), Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(key ? { 'Idempotency-Key': key } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new HttpError(503, 'The event data service is temporarily unavailable.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if ((profile && [403, 404].includes(response.status)) || (allowNotFound && response.status === 404)) return null;
      if (response.status === 403) throw new HttpError(403, 'This staff profile does not have event access.');
      if (response.status === 409) throw new HttpError(409, 'This save conflicts with a previous request.', 'idempotency_conflict');
      if (response.status === 400 || response.status === 422) throw new HttpError(422, 'The event data service rejected the request fields.');
      throw new HttpError(503, 'The event data service is temporarily unavailable.');
    }
    return response.json().catch(() => { throw invalidResponse(); });
  }

  function scope(staff) {
    if (!staff.id || !staff.eventId) throw new HttpError(403, 'This staff profile does not have an active event.');
    return { staffId: staff.id, eventId: staff.eventId };
  }

  return {
    async profile(phone) {
      const result = await request('v1/staff/profile/check', { body: { phone }, profile: true });
      if (!result) return null;
      const entry = result.profile;
      const eventName = typeof entry?.event === 'string' ? entry.event.trim()
        : typeof entry?.event?.name === 'string' ? entry.event.name.trim() : '';
      if (entry?.phone !== phone || ![entry.id, entry.name, entry.eventId, eventName]
        .every(value => typeof value === 'string' && value.trim())) throw invalidResponse();
      return typeof entry.event === 'string' ? entry : { ...entry, event: eventName };
    },
    async list(staff) {
      const contacts = [];
      const visited = new Set();
      let cursor;
      do {
        const page = await request('v1/contacts', { query: { ...scope(staff), limit: '100', ...(cursor ? { cursor } : {}) } });
        if (!Array.isArray(page?.contacts) || (page.nextCursor !== null &&
          (typeof page.nextCursor !== 'string' || !page.nextCursor || visited.has(page.nextCursor)))) throw invalidResponse();
        contacts.push(...page.contacts.map(normalizeRecord));
        cursor = page.nextCursor;
        visited.add(cursor);
      } while (cursor);
      return contacts;
    },
    async get(staff, id) {
      const { staffId, eventId } = scope(staff);
      const result = await request('v1/contacts', { query: { staffId, eventId, contactId: id }, allowNotFound: true });
      if (!result) return null;
      if (Array.isArray(result.contacts)) {
        if (result.contacts.length > 1 || result.nextCursor !== null) throw invalidResponse();
        if (!result.contacts.length) return null;
        if (result.contacts[0]?.id !== id) throw invalidResponse();
        return normalizeRecord(result.contacts[0]);
      }
      if (typeof result.id === 'string') {
        if (result.id !== id) throw invalidResponse();
        if ((result.staffId && result.staffId !== staffId) || (result.eventId && result.eventId !== eventId)) return null;
        return normalizeRecord(result);
      }
      throw invalidResponse();
    },
    async save(staff, contact, key, voice, media = {}) {
      if (voice) throw new HttpError(503, 'Configure ImageKit before saving voice notes.');
      const result = await request('v1/contacts', { body: { ...scope(staff), contact, media }, key });
      if (result?.id && result?.created && result?.contact && typeof result.contact === 'object') {
        return normalizeRecord(result);
      }
      if (result?.contact && typeof result.contact === 'object') {
        return normalizeRecord(result.contact);
      }
      throw invalidResponse();
    },
    audio: () => null
  };
}

export function createBusinessApi(production, store, { env = process.env, fetcher } = {}) {
  if (production || env.BUSINESS_API_PREVIEW === '1') return createRemoteBusinessApi({ env, fetcher });
  return {
    profile(phone) {
      const name = demoStaff.get(phone);
      if (!name) return null;
      store.seed(phone);
      return { id: phone, name, event: 'Webingo Events' };
    },
    list: staff => store.list(staff.id),
    get: (staff, id) => store.get(staff.id, id),
    save: (staff, contact, key, voice) => store.save(staff.id, contact, key, voice),
    audio: (staff, id) => store.audio(staff.id, id)
  };
}
