import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/index.mjs';
import { createImageKit } from '../server/imagekit.mjs';

const agent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1';
const env = {
  MEDIA_STORAGE: 'imagekit', IMAGEKIT_PRIVATE_KEY: 'synthetic-key',
  IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/test'
};

test('a partial ImageKit upload resumes after restart and only the owner can read the saved media', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'webingo-media-'));
  const uploads = { 'front.jpg': 0, 'back.jpg': 0, 'voice.webm': 0 };
  const imageKit = createImageKit({
    env,
    async fetcher(url, options) {
      if (url.startsWith('https://upload.imagekit.io/')) {
        const file = options.body.get('fileName');
        const attempt = ++uploads[file];
        assert.equal(options.body.get('isPrivateFile'), 'true');
        assert.equal(options.body.get('useUniqueFileName'), 'false');
        assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('synthetic-key:').toString('base64'));
        if (file === 'back.jpg' && attempt === 1) return Response.json({}, { status: 502 });
        return Response.json({
          fileId: file, filePath: options.body.get('folder') + '/' + file, isPrivateFile: true
        });
      }
      const link = new URL(url);
      assert.match(link.searchParams.get('ik-s'), /^[a-f0-9]{40}$/);
      assert.ok(Number(link.searchParams.get('ik-t')) > Date.now() / 1000);
      assert.equal(options.headers.Range, 'bytes=0-3');
      return new Response(new Uint8Array([26, 69, 223, 163]), {
        status: 206, headers: { 'Content-Range': 'bytes 0-3/8', 'Content-Length': '4' }
      });
    }
  });

  let app;
  let endpoint;
  async function start() {
    app = createApp({ path: join(dir, 'test.sqlite'), mode: 'demo', imageKit });
    await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
    endpoint = 'http://127.0.0.1:' + app.address().port + '/api/';
  }
  async function stop() {
    if (app?.listening) await new Promise(resolve => app.close(resolve));
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  await start();
  const request = (route, body, cookie, extraHeaders) => fetch(endpoint + route, {
    headers: { 'User-Agent': agent, 'Content-Type': 'application/json', Cookie: cookie ?? '', ...extraHeaders },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  });
  const signIn = async body => (await request('session', body)).headers.get('set-cookie').split(';')[0];

  const cookie = await signIn({ demo: true });
  const payload = {
    contact: { name: 'Synthetic media contact' }, requestKey: randomUUID(),
    photos: { front: '/9j/4A==', back: '/9j/4A==' },
    voice: { type: 'audio/webm;codecs=opus', data: 'GkXfowECAwQ=' }
  };
  const first = await request('contacts', payload, cookie);
  assert.equal(first.status, 502);
  assert.equal((await first.json()).code, 'media_upload_failed');
  assert.deepEqual(uploads, { 'front.jpg': 1, 'back.jpg': 1, 'voice.webm': 1 });
  const before = await (await request('contacts', null, cookie)).json();
  assert.ok(before.contacts.every(contact => contact.name !== payload.contact.name));
  await stop();
  await start();

  const retry = await request('contacts', payload, cookie);
  assert.equal(retry.status, 200);
  const { contact } = await retry.json();
  assert.deepEqual(contact.cardSides, ['front', 'back']);
  assert.equal(contact.hasAudio, true);
  assert.equal(contact.media, undefined);
  const duplicate = await request('contacts', payload, cookie);
  assert.equal((await duplicate.json()).contact.id, contact.id);
  assert.deepEqual(uploads, { 'front.jpg': 1, 'back.jpg': 2, 'voice.webm': 1 });
  const list = await (await request('contacts', null, cookie)).json();
  assert.deepEqual(list.contacts.find(item => item.id === contact.id).cardSides, ['front', 'back']);

  const route = 'contacts/' + contact.id + '/voice';
  const other = await signIn({ phone: '+919876501310' });
  assert.equal((await request(route)).status, 401);
  assert.equal((await request(route, null, other)).status, 404);
  const played = await request(route, null, cookie, { Range: 'bytes=0-3' });
  assert.equal(played.status, 206);
  assert.equal(played.headers.get('Content-Type'), 'audio/webm');
  assert.equal(played.headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await played.arrayBuffer()).byteLength, 4);
});

test('non-ImageKit media entries do not expose broken asset links or fail media sends', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'webingo-media-safe-'));
  const contact = {
    id: 'cnt_curl', created: '2026-12-09T08:08:14.866Z', name: 'Curl Contact',
    role: '', company: '', phones: [], addresses: [], emails: [], websites: [], extras: [], remark: '',
    media: { cardFront: 'https://example.com/front.jpg', front: 'https://example.com/raw-string.jpg' }
  };
  const app = createApp({
    path: join(dir, 'test.sqlite'), mode: 'demo', imageKit: null,
    businessApi: {
      profile: () => ({ id: 'stf_1', name: 'Staff', phone: '+919876501000', eventId: 'evt_1', event: 'Event' }),
      list: () => [contact],
      get: (_staff, id) => (id === contact.id ? contact : null),
      save: () => contact,
      audio: () => null
    }
  });
  await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + app.address().port + '/api/';
  const headers = { 'User-Agent': agent, 'Content-Type': 'application/json' };
  const login = await fetch(base + 'session', { method: 'POST', headers, body: JSON.stringify({ demo: true }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const list = await (await fetch(base + 'contacts', { headers: { ...headers, Cookie: cookie } })).json();
  assert.deepEqual(list.contacts[0].cardSides, []);
  assert.equal(list.contacts[0].hasAudio, false);
  const mediaRes = await fetch(base + 'contacts/' + contact.id + '/media/front', { headers: { ...headers, Cookie: cookie } });
  assert.equal(mediaRes.status, 404);
});
