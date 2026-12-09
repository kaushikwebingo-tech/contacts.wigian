import { createHash } from 'node:crypto';
import { readVoice } from './audio.mjs';
import { readCardPhoto } from './extract.mjs';
import { HttpError } from './http.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
const extensions = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg' };
const isAsset = value => Boolean(value && typeof value === 'object' && typeof value.path === 'string' && typeof value.type === 'string');

function photos(value) {
  if (!value) return {};
  if (typeof value !== 'object' || !value.front) {
    throw new HttpError(422, 'Add a front photo before saving the scan.');
  }
  return Object.fromEntries(['front', 'back'].filter(side => value[side]).map(side => [
    side, { type: 'image/jpeg', bytes: Buffer.from(readCardPhoto(value[side]), 'base64'), filename: `${side}.jpg` }
  ]));
}

export function createContactMedia({ mode, store, business, imageKit }) {
  const active = new Map();
  const owner = staff => JSON.stringify([mode, staff.id, staff.eventId ?? '']);

  function withMedia(contact, assets) {
    const { media, ...safeContact } = contact;
    const references = assets ?? media;
    if (!references) return safeContact;
    return {
      ...safeContact, hasAudio: Boolean(contact.hasAudio || isAsset(references.voice)),
      cardSides: ['front', 'back'].filter(side => isAsset(references[side]))
    };
  }

  function annotateList(staff, list) {
    const assets = store.contactMediaList(owner(staff));
    return list.map(contact => withMedia(contact, assets.get(contact.id)));
  }

  async function storeContact(staff, contact, key, inputs, folderId, scope) {
    const record = store.startMediaSave(scope, key, folderId);
    if (record.fingerprint !== folderId) {
      throw new HttpError(409, 'This draft changed after its first save attempt. Start a new contact to save the changed details.');
    }
    if (record.contactId) {
      const saved = await business.get(staff, record.contactId);
      if (!saved) throw new HttpError(503, 'The saved contact is temporarily unavailable. Try again.');
      return withMedia(saved, record.assets);
    }
    if (!imageKit) throw new HttpError(503, 'Photo and voice storage is temporarily unavailable.');

    const attempts = await Promise.allSettled(Object.entries(inputs)
      .filter(([slot]) => !record.assets[slot])
      .map(async ([slot, input]) => [slot, await imageKit.upload(folderId, input.filename, input)]));
    const assets = { ...record.assets, ...Object.fromEntries(attempts
      .filter(item => item.status === 'fulfilled').map(item => item.value)) };
    store.keepMedia(scope, key, assets);
    const failed = attempts.find(item => item.status === 'rejected');
    if (failed) throw failed.reason;

    const saved = await business.save(staff, contact, key, null, assets);
    store.linkMedia(scope, key, saved.id);
    return withMedia(saved, assets);
  }

  async function save(staff, contact, key, body) {
    const voice = readVoice(body.voice);
    const inputs = photos(body.photos);
    if (voice) inputs.voice = { ...voice, filename: `voice.${extensions[voice.type]}` };
    const scope = owner(staff);
    if (!imageKit && body.photos) throw new HttpError(503, 'Photo storage is temporarily unavailable.');
    if ((!imageKit || !Object.keys(inputs).length) && !store.readMediaSave(scope, key)) {
      return withMedia(await business.save(staff, contact, key, voice));
    }

    const folderId = digest(JSON.stringify([scope, key,
      Object.entries(inputs).map(([slot, input]) => [slot, input.type, digest(input.bytes)])]));
    const payloadId = digest(JSON.stringify([folderId, contact]));
    const operation = JSON.stringify([scope, key]);
    if (active.has(operation)) {
      const ongoing = active.get(operation);
      if (ongoing.payloadId === payloadId) return ongoing.result;
      throw new HttpError(409, 'A save for this draft is already in progress.');
    }
    const result = storeContact(staff, contact, key, inputs, folderId, scope);
    active.set(operation, { payloadId, result });
    try {
      return await result;
    } finally {
      active.delete(operation);
    }
  }

  async function send(req, res, staff, id, slot) {
    const contact = await business.get(staff, id);
    if (!contact) throw new HttpError(404, 'The saved media could not be opened.');
    const asset = store.contactMedia(owner(staff), id)?.[slot] ?? contact.media?.[slot];
    if (!isAsset(asset)) return false;
    if (!imageKit) throw new HttpError(503, 'The saved media is temporarily unavailable.');
    await imageKit.send(req, res, asset);
    return true;
  }

  return { enabled: Boolean(imageKit), annotateList, save, send };
}
