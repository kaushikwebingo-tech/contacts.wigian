import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { demoContacts } from './contacts.mjs';

const DAY_SECONDS = 86_400;
const SESSION_SECONDS = 365 * DAY_SECONDS;
const RENEW_AFTER = 7 * DAY_SECONDS;
const hash = value => createHash('sha256').update(value).digest('hex');

export function createStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, staff TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS demo_seed (owner TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, created TEXT NOT NULL,
      data TEXT NOT NULL, request_key TEXT NOT NULL, audio BLOB, audio_type TEXT,
      UNIQUE(owner, request_key)
    );
    CREATE INDEX IF NOT EXISTS contacts_owner_created
      ON contacts(owner, created DESC);
    CREATE TABLE IF NOT EXISTS contact_media (
      owner TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL,
      contact_id TEXT, assets TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY(owner, request_key)
    );
    CREATE INDEX IF NOT EXISTS contact_media_by_contact ON contact_media(owner, contact_id);
    CREATE TABLE IF NOT EXISTS messages (
      owner TEXT NOT NULL, contact_id TEXT NOT NULL, phone TEXT NOT NULL,
      template TEXT NOT NULL, state TEXT NOT NULL, updated INTEGER NOT NULL,
      PRIMARY KEY(owner, contact_id, phone, template)
    );
  `);

  function createSession(staff) {
    const token = randomBytes(32).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), JSON.stringify(staff), now + SESSION_SECONDS);
    return token;
  }

  function session(token) {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = db.prepare('SELECT staff, expires FROM sessions WHERE token = ? AND expires > ?')
      .get(hash(token), Math.floor(Date.now() / 1000));
    return row ? { staff: JSON.parse(row.staff), expires: row.expires } : null;
  }

  function renewSession(token, session) {
    const now = Math.floor(Date.now() / 1000);
    if (session.expires > now + SESSION_SECONDS - RENEW_AFTER) return false;
    return Boolean(db.prepare('UPDATE sessions SET expires = ? WHERE token = ? AND expires > ? AND expires = ?')
      .run(now + SESSION_SECONDS, hash(token), now, session.expires).changes);
  }

  function clearSession(token) {
    if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(hash(token));
  }

  function seed(owner) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = db.prepare('INSERT OR IGNORE INTO demo_seed VALUES (?)').run(owner);
      if (result.changes) demoContacts.forEach((entry, index) => {
        const created = new Date(Date.now() - (index + 1) * 15 * 60_000).toISOString();
        db.prepare('INSERT INTO contacts (id, owner, created, data, request_key) VALUES (?, ?, ?, ?, ?)')
          .run(randomUUID(), owner, created, JSON.stringify(entry), `seed-${index}`);
      });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function materialize(row) {
    return row && { ...JSON.parse(row.data), id: row.id, created: row.created, hasAudio: Boolean(row.audio_type) };
  }

  function list(owner) {
    return db.prepare('SELECT id, created, data, audio_type FROM contacts WHERE owner = ? ORDER BY created DESC, id')
      .all(owner).map(materialize);
  }

  function get(owner, id) {
    return materialize(db.prepare('SELECT id, created, data, audio_type FROM contacts WHERE owner = ? AND id = ?').get(owner, id));
  }

  function save(owner, contact, requestKey, voice) {
    db.prepare(`INSERT INTO contacts VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner, request_key) DO NOTHING`)
      .run(randomUUID(), owner, new Date().toISOString(), JSON.stringify(contact), requestKey,
        voice?.bytes ?? null, voice?.type ?? null);
    return materialize(db.prepare('SELECT id, created, data, audio_type FROM contacts WHERE owner = ? AND request_key = ?')
      .get(owner, requestKey));
  }

  function audio(owner, id) {
    return db.prepare('SELECT audio, audio_type FROM contacts WHERE owner = ? AND id = ?').get(owner, id);
  }

  function readMediaSave(owner, key) {
    const row = db.prepare('SELECT fingerprint, contact_id, assets FROM contact_media WHERE owner = ? AND request_key = ?')
      .get(owner, key);
    return row && { fingerprint: row.fingerprint, contactId: row.contact_id, assets: JSON.parse(row.assets) };
  }

  function startMediaSave(owner, key, fingerprint) {
    db.prepare(`INSERT OR IGNORE INTO contact_media (owner, request_key, fingerprint) VALUES (?, ?, ?)`)
      .run(owner, key, fingerprint);
    return readMediaSave(owner, key);
  }

  function keepMedia(owner, key, assets) {
    db.prepare('UPDATE contact_media SET assets = ? WHERE owner = ? AND request_key = ?')
      .run(JSON.stringify(assets), owner, key);
  }

  function linkMedia(owner, key, id) {
    db.prepare('UPDATE contact_media SET contact_id = ? WHERE owner = ? AND request_key = ?').run(id, owner, key);
  }

  function contactMedia(owner, id) {
    const row = db.prepare('SELECT assets FROM contact_media WHERE owner = ? AND contact_id = ?').get(owner, id);
    return row && JSON.parse(row.assets);
  }

  function contactMediaList(owner) {
    const rows = db.prepare('SELECT contact_id, assets FROM contact_media WHERE owner = ? AND contact_id IS NOT NULL')
      .all(owner);
    return new Map(rows.map(row => [row.contact_id, JSON.parse(row.assets)]));
  }

  function beginMessage(owner, id, phone, template) {
    const result = db.prepare(`INSERT INTO messages VALUES (?, ?, ?, ?, 'pending', ?)
      ON CONFLICT(owner, contact_id, phone, template)
      DO UPDATE SET state = 'pending', updated = excluded.updated WHERE messages.state = 'rejected'`)
      .run(owner, id, phone, template, Date.now());
    if (result.changes) return 'new';
    const current = db.prepare(`SELECT state, updated FROM messages
      WHERE owner = ? AND contact_id = ? AND phone = ? AND template = ?`).get(owner, id, phone, template);
    if (current.state === 'pending' && Date.now() - current.updated > 30_000) return 'uncertain';
    return current.state;
  }

  function finishMessage(owner, id, phone, template, state) {
    db.prepare(`UPDATE messages SET state = ?, updated = ?
      WHERE owner = ? AND contact_id = ? AND phone = ? AND template = ?`)
      .run(state, Date.now(), owner, id, phone, template);
  }

  return { close: () => db.close(), createSession, session, renewSession, clearSession, seed, list, get, save, audio,
    readMediaSave, startMediaSave, keepMedia, linkMedia, contactMedia, contactMediaList,
    beginMessage, finishMessage, sessionSeconds: SESSION_SECONDS };
}
