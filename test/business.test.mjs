import assert from 'node:assert/strict';
import test from 'node:test';
import { createBusinessApi, createRemoteBusinessApi } from '../server/business.mjs';
import { cleanContact } from '../server/contacts.mjs';
import { createApp } from '../server/index.mjs';

test('production adapter signs requests, pages contacts, and maps idempotent saves', async t => {
  const staff = { id: 'staff_001', name: 'Meera Das', phone: '+919876501310', eventId: 'event_001', event: 'Partner Meet' };
  const draft = cleanContact({ name: 'Mira Sen' });
  const media = { front: { id: 'asset-001', path: '/webingo-event-media/' + 'a'.repeat(64) + '/front.jpg', type: 'image/jpeg', size: 120 } };
  const record = { ...draft, id: 'contact_001', created: '2026-12-09T06:30:00.000Z', media };
  const keys = [];
  const business = createRemoteBusinessApi({
    env: { BUSINESS_API_BASE_URL: 'https://api.example.com/bridge/', BUSINESS_API_TOKEN: 'synthetic' },
    async fetcher(url, options) {
      assert.equal(url.origin, 'https://api.example.com');
      assert.equal(options.headers.Authorization, 'Bearer synthetic');
      assert.equal(options.redirect, 'error');
      if (url.pathname === '/bridge/v1/staff/profile/check') {
        assert.deepEqual(JSON.parse(options.body), { phone: staff.phone });
        return Response.json({ profile: staff });
      }
      assert.equal(url.pathname, '/bridge/v1/contacts');
      if (options.method === 'POST') {
        const body = JSON.parse(options.body);
        assert.deepEqual(body, { staffId: staff.id, eventId: staff.eventId, contact: draft, media: {} });
        const key = options.headers['Idempotency-Key'];
        keys.push(key);
        return Response.json({ contact: record }, { status: keys.length === 1 ? 201 : 200 });
      }
      assert.equal(url.searchParams.get('staffId'), staff.id);
      assert.equal(url.searchParams.get('eventId'), staff.eventId);
      if (url.searchParams.has('contactId')) {
        return Response.json({ contacts: url.searchParams.get('contactId') === record.id ? [record] : [], nextCursor: null });
      }
      if (!url.searchParams.has('cursor')) return Response.json({ contacts: [record], nextCursor: 'page+2' });
      assert.equal(url.searchParams.get('cursor'), 'page+2');
      return Response.json({ contacts: [], nextCursor: null });
    }
  });
  assert.deepEqual(await business.profile(staff.phone), staff);
  assert.deepEqual(await business.get(staff, record.id), record);
  assert.equal(await business.get(staff, 'missing'), null);
  assert.deepEqual(await business.list(staff), [record]);
  const key = '3fb8ae50-39cb-4c83-a6b0-f27dfc398aa0';
  assert.deepEqual(await business.save(staff, draft, key), record);
  assert.deepEqual(await business.save(staff, draft, key), record);
  assert.deepEqual(keys, [key, key]);

  const origin = 'https://contacts.example.com';
  const proxyKey = 'test-only-shared-proxy-secret-abcdef';
  const server = createApp({ path: ':memory:', mode: 'production', origin, proxyKey, businessApi: business, imageKit: null });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = 'http://127.0.0.1:' + server.address().port;
  const logo = await fetch(root + '/webingo-logo.png');
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get('content-type'), 'image/png');
  await logo.body.cancel();
  const headers = {
    'User-Agent': 'Mozilla/5.0 (iPhone) Mobile', 'Content-Type': 'application/json',
    'X-Webingo-Proxy-Key': proxyKey, 'X-Webingo-Staff-Phone': staff.phone, Origin: origin
  };
  const login = await fetch(root + '/api/session', { method: 'POST', headers, body: JSON.stringify({ phone: staff.phone }) });
  assert.equal(login.status, 200);
  headers.Cookie = login.headers.get('set-cookie').split(';')[0];
  const result = await fetch(root + '/api/contacts', { headers });
  const { contacts } = await result.json();
  assert.deepEqual(contacts[0].cardSides, ['front']);
  assert.equal(contacts[0].media, undefined);
});

test('remote adapter handles wigian event objects, optional auth, nested records, and 404/400 status codes', async () => {
  const staff = { id: 'stf_919876501000', name: 'Event Staff', phone: '+919876501000', eventId: 'evt_wigian_default', event: 'Wigian Networking Event' };
  const nestedRecord = {
    id: 'cnt_001',
    staffId: staff.id,
    eventId: staff.eventId,
    contact: { name: 'Rahul Sharma', phone: '+919811111111', email: 'rahul@example.com', company: 'Acme Pvt Ltd', designation: 'Director' },
    media: { cardFront: 'https://example.com/front.jpg' },
    created: '2026-12-09T08:08:14.866Z'
  };
  const business = createBusinessApi(false, null, {
    env: { BUSINESS_API_BASE_URL: 'https://api.wigian.in', BUSINESS_API_PREVIEW: '1' },
    async fetcher(url, options) {
      assert.equal(options.headers.Authorization, undefined);
      if (url.pathname === '/v1/staff/profile/check') {
        return Response.json({
          profile: {
            id: staff.id, name: staff.name, phone: staff.phone, eventId: staff.eventId,
            event: { id: staff.eventId, name: staff.event, code: 'WIG-EVT-2026', location: 'Kolkata' }
          }
        });
      }
      if (options.method === 'POST') {
        const body = JSON.parse(options.body);
        if (body.contact.name === 'Bad') return Response.json({ error: 'Invalid' }, { status: 400 });
        return Response.json({ id: 'cnt_002', staffId: staff.id, eventId: staff.eventId, contact: body.contact, media: null, created: nestedRecord.created }, { status: 201 });
      }
      if (url.searchParams.get('contactId') === 'missing') {
        return Response.json({ error: 'Contact not found', code: 'CONTACT_NOT_FOUND' }, { status: 404 });
      }
      if (url.searchParams.get('contactId') === nestedRecord.id) {
        return Response.json(nestedRecord);
      }
      return Response.json({ contacts: [nestedRecord], nextCursor: null });
    }
  });

  assert.deepEqual(await business.profile(staff.phone), staff);
  const listed = await business.list(staff);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].role, 'Director');
  assert.equal(listed[0].phones[0].e164, '+919811111111');
  assert.equal(listed[0].phones[0].type, 'mobile');
  assert.deepEqual(listed[0].emails, ['rahul@example.com']);

  const fetched = await business.get(staff, nestedRecord.id);
  assert.equal(fetched.id, nestedRecord.id);
  assert.equal(await business.get(staff, 'missing'), null);

  const saved = await business.save(staff, cleanContact({ name: 'Mira Sen' }), 'key-1');
  assert.equal(saved.id, 'cnt_002');
  assert.equal(saved.name, 'Mira Sen');
  await assert.rejects(business.save(staff, cleanContact({ name: 'Bad' }), 'key-2'), { status: 422 });
});
