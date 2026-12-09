import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createApp } from '../server/index.mjs';
import { createExtractor } from '../server/extract.mjs';
import { createStore } from '../server/store.mjs';
import { createMessenger, sendContactMessage } from '../server/whatsapp.mjs';

const phoneAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1';

test('demo saves and WhatsApp retries are idempotent and scoped to the signed-in staff member', async t => {
  const server = createApp({ mode: 'demo', path: ':memory:', imageKit: null });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  const headers = { 'User-Agent': phoneAgent, 'Content-Type': 'application/json' };
  const fetchRoute = (route, body, cookie) => fetch(endpoint + '/api/' + route, {
    headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  });
  async function signIn(body) {
    const response = await fetchRoute('session', body);
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict; Max-Age=31536000/);
    return cookie.split(';')[0];
  }

  const cookie = await signIn({ demo: true });
  const otherCookie = await signIn({ phone: '+919876501310' });
  const session = await (await fetchRoute('session', null, otherCookie)).json();
  assert.equal(session.staff.name, 'Meera Das');
  assert.equal((await fetchRoute('session', { phone: '+919876501311' })).status, 403);
  assert.deepEqual(await (await fetchRoute('contacts', null, cookie)).json(), { contacts: [] });
  assert.equal((await fetchRoute('extract', { sample: true }, cookie)).status, 422);
  const input = {
    requestKey: randomUUID(),
    contact: { name: 'Test Attendee', phones: [{ label: 'Mobile', number: '+919876501040' }] }
  };
  const saves = await Promise.all([fetchRoute('contacts', input, cookie), fetchRoute('contacts', input, cookie)]);
  assert.ok(saves.every(response => response.ok));
  const [first, second] = await Promise.all(saves.map(response => response.json()));
  assert.equal(first.contact.id, second.contact.id);

  const message = { id: first.contact.id, phone: first.contact.phones[0].e164, consent: true };
  assert.equal((await fetchRoute('messages', message, otherCookie)).status, 404);
  assert.equal((await fetchRoute('messages', { ...message, consent: false }, cookie)).status, 422);
  assert.deepEqual(await (await fetchRoute('messages', message, cookie)).json(), { state: 'accepted' });
  assert.deepEqual(await (await fetchRoute('messages', message, cookie)).json(), { state: 'accepted', duplicate: true });
  assert.equal((await fetch(endpoint + '/api/session')).status, 403);
});

test('Gemini receives both sides and 11za receives ordered template fields', async () => {
  const photo = '/9j/4A==';
  const extractor = createExtractor({
    env: { GEMINI_API_KEY: 'synthetic' },
    async fetcher(url, options) {
      assert.match(url, /gemini-3\.1-flash-lite:generateContent$/);
      const request = JSON.parse(options.body);
      const images = request.contents[0].parts.filter(item => item.inlineData);
      assert.deepEqual(images.map(item => item.inlineData.data), [photo, photo]);
      assert.equal(request.generationConfig.responseJsonSchema.properties.addresses.type, 'array');
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"name":"Test Attendee"}' }] } }] });
    }
  });
  assert.equal((await extractor({ front: photo, back: photo })).name, 'Test Attendee');

  let payload;
  let providerResponse = { IsSuccess: true, Status: 200 };
  const messenger = createMessenger(true, {
    env: {
      WA_TEMPLATE_NAME: 'example_event', WA_AUTH_TOKEN: 'synthetic', WA_ORIGIN_WEBSITE: 'example.com',
      CALENDLY_URL: 'https://calendly.com/example/meeting', BROWSER_DOWNLOAD_URL: 'https://example.com/browser',
      WA_BUTTON_VALUES: '["meeting", "browser"]'
    },
    async fetcher(url, options) {
      assert.equal(url, 'https://api.11za.in/apis/template/sendTemplate');
      payload = JSON.parse(options.body);
      return Response.json(providerResponse);
    }
  });
  const message = { name: 'Test Attendee', senderName: 'Meera Das', phone: '+919876501000' };
  assert.equal(await messenger.send(message), 'accepted');
  assert.equal(payload.sendto, '919876501000');
  assert.deepEqual(payload.data, ['Test Attendee', 'Meera Das']);
  assert.deepEqual(payload.buttonValue, ['meeting', 'browser']);
  providerResponse = { IsSuccess: false, Status: 400 };
  assert.equal(await messenger.send(message), 'rejected');
  providerResponse = {};
  assert.equal(await messenger.send(message), 'uncertain');

  let previewPayload;
  const previewMessenger = createMessenger(false, {
    env: {
      WA_PREVIEW: '1',
      WA_TEMPLATE_NAME: 'webingo_event_followup',
      WA_AUTH_TOKEN: 'synthetic-token',
      WA_ORIGIN_WEBSITE: 'webingo.in',
      WA_MEDIA_URL: 'https://11zamedia.11za.in/webingo2/Template/IMG/Pasted_image-507556.png',
      WA_BUTTON_VALUES: '["https://webingo.in/","https://webingo.in/"]'
    },
    async fetcher(_url, options) {
      previewPayload = JSON.parse(options.body);
      return Response.json({ IsSuccess: true, Status: 200 });
    }
  });
  assert.equal(previewMessenger.info.ready, true);
  assert.equal(previewMessenger.info.live, true);
  assert.equal(previewMessenger.info.calendly, 'https://webingo.in/');
  assert.equal(previewMessenger.info.download, 'https://webingo.in/');
  assert.equal(await previewMessenger.send(message), 'accepted');
  assert.equal(previewPayload.myfile, 'https://11zamedia.11za.in/webingo2/Template/IMG/Pasted_image-507556.png');
  assert.deepEqual(previewPayload.buttonValue, ['https://webingo.in/', 'https://webingo.in/']);
});

test('extraction only returns fields read from a photo and never substitutes sample data', async () => {
  const front = '/9j/4A==';
  const warn = console.warn;
  let requests = 0;
  let result = { company: 'Card company', extras: [{ label: 'Member ID', value: '42' }] };
  let providerStatus = 200;
  const extractor = createExtractor({
    env: { GEMINI_API_KEY: 'synthetic', GEMINI_MODEL: 'gemini-custom' },
    async fetcher(url) {
      requests++;
      assert.match(url, /gemini-custom:generateContent$/);
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] },
        { status: providerStatus });
    }
  });
  await assert.rejects(extractor({ sample: true }), { status: 422 });
  await assert.rejects(createExtractor({ env: {} })({ front }), { status: 503 });
  assert.equal(requests, 0);
  assert.deepEqual(await extractor({ front }), {
    name: '', role: '', company: 'Card company', phones: [], addresses: [], emails: [], websites: [],
    extras: [{ label: 'Member ID', value: '42' }], remark: ''
  });
  result = {};
  await assert.rejects(extractor({ front: '/9j/4B==' }), { status: 422 });
  providerStatus = 429;
  console.warn = () => {};
  await assert.rejects(extractor({ front: '/9j/4C==' }), { status: 429, code: 'gemini_quota' });
  console.warn = warn;
  assert.equal(requests, 3);
});


test('WhatsApp takes the sender name from the signed-in staff profile', async () => {
  const staff = { id: 'staff_002', name: 'Meera Das' };
  const recipient = '+919876501040';
  const body = { id: 'contact_001', phone: recipient, consent: true, senderName: 'Other Sender' };
  const store = createStore(':memory:');
  try {
    const sent = await sendContactMessage({
      staff, body, store,
      business: { get: async () => ({ name: 'Mira Sen', phones: [{ type: 'mobile', e164: recipient }] }) },
      messenger: {
        info: { ready: true }, template: 'webingo_event_followup',
        async send(message) {
          assert.deepEqual(message, { name: 'Mira Sen', senderName: 'Meera Das', phone: recipient });
          return 'accepted';
        }
      }
    });
    assert.deepEqual(sent, { state: 'accepted' });
  } finally {
    store.close();
  }
});

test('staff sessions renew after time passes and keep the same profile', t => {
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const store = createStore(':memory:');
  t.after(() => store.close());
  const staff = { id: 'staff_002', name: 'Meera Das', phone: '+919876501310' };
  const token = store.createSession(staff);
  const original = store.session(token);
  assert.equal(store.renewSession(token, original), false);
  Date.now.mock.mockImplementation(() => now + 8 * 86_400_000);
  assert.equal(store.renewSession(token, original), true);
  assert.deepEqual(store.session(token).staff, staff);
  assert.ok(store.session(token).expires > original.expires);
});

test('legacy seeded attendees stay hidden while saved contacts remain available', t => {
  const store = createStore(':memory:');
  t.after(() => store.close());
  const owner = 'local-staff';
  const seeded = store.save(owner, { name: 'Legacy sample' }, 'seed-0');
  const saved = store.save(owner, { name: 'Reviewed contact' }, randomUUID());
  assert.deepEqual(store.list(owner).map(contact => contact.id), [saved.id]);
  assert.equal(store.get(owner, seeded.id), undefined);
  assert.equal(store.get(owner, saved.id).name, 'Reviewed contact');
});

test('an overloaded Gemini falls back to a second model, backs off, and failures are reported by kind', async () => {
  const reply = text => () => Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  const busy = () => Response.json({ error: { message: 'This model is currently experiencing high demand.' } }, { status: 503 });
  let clock = Date.UTC(2026, 11, 9, 12);
  const replies = [];
  const seen = [];
  const extractor = createExtractor({
    env: { GEMINI_API_KEY: 'synthetic' },
    now: () => clock,
    async fetcher(url, options) {
      seen.push({ model: url.match(/models\/([^:]+)/)[1], config: JSON.parse(options.body).generationConfig });
      return replies.shift()();
    }
  });
  const quiet = [console.warn, console.error];
  console.warn = console.error = () => {};
  try {
    // Main model overloaded: the fallback model answers at once.
    replies.push(busy, reply('{"company":"Busy Co"}'));
    assert.equal((await extractor({ front: '/9j/4A==' })).company, 'Busy Co');
    assert.deepEqual(seen.map(item => item.model), ['gemini-3.1-flash-lite', 'gemini-2.5-flash-lite']);
    assert.equal(seen[0].config.mediaResolution, 'MEDIA_RESOLUTION_HIGH');

    // The same photos again reuse the answer without spending quota.
    assert.equal((await extractor({ front: '/9j/4A==' })).company, 'Busy Co');
    assert.equal(seen.length, 2);

    replies.push(() => Response.json({ error: { message: 'Unknown name "mediaResolution"' } }, { status: 400 }), reply('{"company":"Plain Co"}'));
    assert.equal((await extractor({ front: '/9j/4B==' })).company, 'Plain Co');
    assert.equal(seen[3].config.mediaResolution, undefined);

    // Both models overloaded: report busy, then wait longer each time without calling Gemini meanwhile.
    replies.push(busy, busy);
    const first = await extractor({ front: '/9j/4C==' }).catch(error => error);
    assert.equal(first.code, 'gemini_busy');
    assert.equal(first.retryAfter, 20);
    const calls = seen.length;
    const waiting = await extractor({ front: '/9j/4C==' }).catch(error => error);
    assert.equal(waiting.code, 'gemini_busy');
    assert.equal(seen.length, calls);
    clock += 21_000;
    replies.push(busy, busy);
    assert.equal((await extractor({ front: '/9j/4C==' }).catch(error => error)).retryAfter, 40);
    clock += 41_000;

    // A retired fallback model is dropped; the main model carries on alone.
    replies.push(busy, () => Response.json({ error: { message: 'model not found' } }, { status: 404 }));
    await assert.rejects(extractor({ front: '/9j/4D==' }), { code: 'gemini_busy' });
    clock += 81_000;
    replies.push(reply('{"company":"Back Co"}'));
    assert.equal((await extractor({ front: '/9j/4D==' })).company, 'Back Co');
    replies.push(busy, reply('{"company":"Solo Co"}'));
    assert.equal((await extractor({ front: '/9j/4E==' })).company, 'Solo Co');
    assert.deepEqual(seen.slice(-2).map(item => item.model), ['gemini-3.1-flash-lite', 'gemini-3.1-flash-lite']);

    replies.push(() => Response.json({ error: { message: 'Invalid argument' } }, { status: 400 }));
    await assert.rejects(extractor({ front: '/9j/4F==' }), { status: 502 });
    replies.push(() => Response.json({ error: { message: 'API key expired. Please renew the API key.' } }, { status: 400 }));
    await assert.rejects(extractor({ front: '/9j/4G==' }), { status: 503, code: 'gemini_unavailable' });
  } finally {
    [console.warn, console.error] = quiet;
  }
});

test('free-tier pacing keeps under the per-minute and daily Gemini quota', async () => {
  let clock = Date.UTC(2026, 11, 9, 12);
  let calls = 0;
  const ok = () => Response.json({ candidates: [{ content: { parts: [{ text: '{"company":"Paced Co"}' }] } }] });
  const paced = createExtractor({
    env: { GEMINI_API_KEY: 'synthetic', GEMINI_RPM: '2', GEMINI_RPD: '3' },
    now: () => clock,
    async fetcher() {
      calls++;
      return ok();
    }
  });
  await paced({ front: '/9j/4A==' });
  await paced({ front: '/9j/4B==' });
  const minute = await paced({ front: '/9j/4C==' }).catch(error => error);
  assert.equal(minute.status, 429);
  assert.equal(minute.code, 'gemini_busy');
  assert.ok(minute.retryAfter > 20 && minute.retryAfter <= 61);
  assert.equal(calls, 2);
  clock += 61_000;
  await paced({ front: '/9j/4C==' });
  const daily = await paced({ front: '/9j/4D==' }).catch(error => error);
  assert.equal(daily.code, 'gemini_daily_limit');
  assert.ok(daily.retryAfter > 60);
  assert.equal(calls, 3);

  // Gemini's own daily-quota answer stops further calls until the quota resets.
  const quiet = console.warn;
  console.warn = () => {};
  try {
    let geminiCalls = 0;
    const limited = createExtractor({
      env: { GEMINI_API_KEY: 'synthetic' },
      async fetcher() {
        geminiCalls++;
        return Response.json({ error: { message: 'Quota exceeded', details: [
          { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '40s' }
        ] } }, { status: 429 });
      }
    });
    await assert.rejects(limited({ front: '/9j/4A==' }), { status: 429, code: 'gemini_daily_limit' });
    await assert.rejects(limited({ front: '/9j/4B==' }), { status: 429, code: 'gemini_daily_limit' });
    assert.equal(geminiCalls, 1);
  } finally {
    console.warn = quiet;
  }
});
