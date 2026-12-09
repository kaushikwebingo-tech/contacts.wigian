import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyPhone, cleanContact, signInPhone } from './contacts.mjs';
import { createRateLimiter, enforceOrigin, HttpError, isPhone, json, readJson } from './http.mjs';
import { createStore } from './store.mjs';
import { createBusinessApi } from './business.mjs';
import { createExtractor } from './extract.mjs';
import { sendVoice } from './audio.mjs';
import { createImageKit } from './imagekit.mjs';
import { createContactMedia } from './media.mjs';
import { createMessenger, sendContactMessage } from './whatsapp.mjs';

const root = new URL('../public/', import.meta.url);
const file = (name, type) => ({ url: new URL(name, root), type });
const assets = new Map([
  ['/app.css', file('app.css', 'text/css; charset=utf-8')],
  ...['app', 'ui', 'capture', 'card-outline', 'editor', 'contact', 'voice', 'queue'].map(name =>
    [`/${name}.js`, file(`${name}.js`, 'text/javascript; charset=utf-8')]),
  ['/webingo-logo.png', file('webingo-logo.png', 'image/png')],
  ['/favicon.svg', file('favicon.svg', 'image/svg+xml')]
]);
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()'
};

function tokenFrom(req) {
  return /(?:^|;\s*)webingo_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
}

function matches(value, secret) {
  const left = Buffer.from(value ?? '');
  const right = Buffer.from(secret);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createApp({
  path = process.env.DATABASE_PATH || fileURLToPath(new URL('../data/webingo.sqlite', import.meta.url)),
  mode = process.env.APP_MODE || 'demo',
  origin = process.env.APP_ORIGIN,
  proxyKey = process.env.STAFF_PROXY_KEY,
  businessApi,
  imageKit = createImageKit()
} = {}) {
  const production = mode === 'production';
  const demo = !production && process.env.BUSINESS_API_PREVIEW !== '1';
  if (!['demo', 'production'].includes(mode)) throw new Error('APP_MODE must be demo or production.');
  if (production && (!origin?.startsWith('https://') || (proxyKey?.length ?? 0) < 32)) {
    throw new Error('Production requires an HTTPS APP_ORIGIN and a STAFF_PROXY_KEY of at least 32 characters.');
  }
  const store = createStore(path);
  const business = businessApi ?? createBusinessApi(production, store);
  const media = createContactMedia({ mode, store, business, imageKit });
  const limit = createRateLimiter();
  const extractCard = createExtractor();
  const messenger = createMessenger(production);
  const setSession = (res, token) => res.setHeader('Set-Cookie',
    `webingo_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${store.sessionSeconds}${production ? '; Secure' : ''}`);

  function accessPhone(req) {
    if (!production) return '';
    if (!matches(req.headers['x-webingo-proxy-key'], proxyKey)) {
      throw new HttpError(403, 'Open Webingo through your staff access link.');
    }
    return signInPhone(req.headers['x-webingo-staff-phone']);
  }

  async function api(req, res, route) {
    if (!isPhone(req.headers)) throw new HttpError(403, 'Open Webingo on a mobile phone.');
    if (req.method === 'POST') enforceOrigin(req, origin);
    const trustedPhone = accessPhone(req);
    const token = tokenFrom(req);
    const session = store.session(token);
    const staff = session?.staff;
    const authorized = staff && (!production || staff.phone === trustedPhone);
    const client = production ? trustedPhone : req.socket.remoteAddress;

    if (authorized && !(route === '/api/session' && req.method === 'POST') && store.renewSession(token, session)) {
      setSession(res, token);
    }
    if (route === '/api/session' && req.method === 'GET') {
      return json(res, 200, { staff: authorized ? staff : null, demo, media: media.enabled, messaging: messenger.info });
    }
    if (route === '/api/session' && req.method === 'POST') {
      limit(`login:${client}`, 30, 300_000);
      const body = await readJson(req);
      const phone = signInPhone(demo && body.demo === true ? '+919876501000' : body.phone);
      if (production && phone !== trustedPhone) throw new HttpError(403, 'Use the mobile number on your staff account.');
      const profile = await business.profile(phone);
      const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
      if (!profile?.id || !name) throw new HttpError(403, 'This mobile number does not have an active staff profile.');
      store.clearSession(token);
      const eventName = typeof profile.event === 'string' ? profile.event : profile.event?.name ?? '';
      const user = {
        id: String(profile.id), name, event: String(eventName), phone,
        ...(profile.eventId ? { eventId: String(profile.eventId) } : {})
      };
      setSession(res, store.createSession(user));
      return json(res, 200, { staff: user });
    }
    if (!authorized) throw new HttpError(401, 'Sign in to continue.');
    if (route === '/api/contacts' && req.method === 'GET') {
      return json(res, 200, { contacts: media.annotateList(staff, await business.list(staff)) });
    }
    if (route === '/api/messages' && req.method === 'POST') {
      limit(`messages:${staff.id}`, 25, 300_000);
      const body = await readJson(req);
      const result = await sendContactMessage({ staff, business, store, messenger, body });
      return json(res, 200, result);
    }
    if (route === '/api/contacts' && req.method === 'POST') {
      limit(`save:${staff.id}`, 40, 300_000);
      const body = await readJson(req, 7_000_000);
      if (typeof body.requestKey !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.requestKey)) {
        throw new HttpError(422, 'Start a new contact and try saving again.');
      }
      const contact = cleanContact(body.contact, { requireName: true });
      const result = await media.save(staff, contact, body.requestKey, body);
      return json(res, 200, { contact: result });
    }
    const asset = /^\/api\/contacts\/([^/]+)\/(voice|media\/(?:front|back))$/.exec(route);
    if (asset && ['GET', 'HEAD'].includes(req.method)) {
      let id;
      try {
        id = decodeURIComponent(asset[1]);
      } catch {
        throw new HttpError(404, 'The saved media could not be opened.');
      }
      const slot = asset[2].split('/').at(-1);
      if (await media.send(req, res, staff, id, slot)) return;
      if (slot === 'voice') return sendVoice(req, res, await business.audio(staff, id));
      throw new HttpError(404, 'The saved photo could not be opened.');
    }
    if (route === '/api/phones/inspect' && req.method === 'POST') {
      limit(`phones:${staff.id}`, 180, 60_000);
      const { phones } = await readJson(req);
      const items = Array.isArray(phones) ? phones.slice(0, 20).map(classifyPhone) : [];
      return json(res, 200, { phones: items });
    }
    if (route === '/api/extract' && req.method === 'POST') {
      limit(`extract:${staff.id}`, 25, 300_000);
      const body = await readJson(req, 2_850_000);
      return json(res, 200, { contact: await extractCard(body) });
    }
    throw new HttpError(404, 'This action is unavailable.');
  }

  async function serve(req, res) {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const route = new URL(req.url, 'http://localhost').pathname;
    if (route.startsWith('/api/')) return api(req, res, route);
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'This method is unavailable.');
    let entry = assets.get(route);
    if (route === '/') {
      if (production) accessPhone(req);
      entry = file(isPhone(req.headers) ? 'index.html' : 'unsupported.html', 'text/html; charset=utf-8');
    }
    if (!entry) throw new HttpError(404, 'This page is unavailable.');
    const data = await readFile(entry.url);
    if (route !== '/') {
      // Phones check for a newer file on every load, so an update never runs with stale code.
      const tag = `"${createHash('sha1').update(data).digest('base64url')}"`;
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('ETag', tag);
      if (req.headers['if-none-match'] === tag) {
        res.writeHead(304);
        return res.end();
      }
    }
    res.writeHead(200, { 'Content-Type': entry.type, 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const server = createServer({ requestTimeout: 35_000, headersTimeout: 10_000 }, (req, res) => {
    serve(req, res).catch(error => {
      if (res.destroyed || res.headersSent) return;
      if (!(error instanceof HttpError)) console.error('Unhandled request error', error.name, error.code ?? '');
      json(res, error.status || 500, {
        error: error instanceof HttpError ? error.message : 'Something went wrong. Please try again.',
        ...(error.code ? { code: error.code } : {}),
        ...(error.retryAfter ? { retryAfter: error.retryAfter } : {})
      });
    });
  });
  server.on('close', store.close);
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  createApp().listen(port, host, () => console.log(`Webingo running at http://${host}:${port}`));
}
