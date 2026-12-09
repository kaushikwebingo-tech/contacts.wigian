import { createHmac } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { HttpError } from './http.mjs';

const uploadUrl = 'https://upload.imagekit.io/api/v1/files/upload';
const allowedPath = /^\/webingo-event-media\/[a-f0-9]{64}\/(?:front\.jpg|back\.jpg|voice\.(?:webm|mp4|ogg))$/;

export function createImageKit({ env = process.env, fetcher = fetch } = {}) {
  const storage = env.MEDIA_STORAGE?.trim() || 'local';
  if (storage === 'local') return null;
  if (storage !== 'imagekit') throw new Error('MEDIA_STORAGE must be local or imagekit.');
  const key = env.IMAGEKIT_PRIVATE_KEY?.trim();
  const endpoint = env.IMAGEKIT_URL_ENDPOINT?.trim().replace(/\/$/, '');
  if (!key || !/^https:\/\/ik\.imagekit\.io\/[a-zA-Z0-9_-]+$/.test(endpoint ?? '')) {
    throw new Error('ImageKit requires IMAGEKIT_PRIVATE_KEY and an ImageKit URL endpoint.');
  }

  function signedUrl(path) {
    if (!allowedPath.test(path)) throw new Error('Invalid ImageKit asset path.');
    const expires = Math.floor(Date.now() / 1000) + 120;
    const signature = createHmac('sha1', key).update(path.slice(1) + expires).digest('hex');
    return `${endpoint}${path}?ik-t=${expires}&ik-s=${signature}`;
  }

  async function upload(folderId, filename, { bytes, type }) {
    const folder = `/webingo-event-media/${folderId}`;
    const path = `${folder}/${filename}`;
    if (!allowedPath.test(path)) throw new Error('Invalid ImageKit asset path.');
    const form = new FormData();
    form.set('file', new Blob([bytes], { type }), filename);
    form.set('fileName', filename);
    form.set('folder', folder);
    form.set('isPrivateFile', 'true');
    form.set('responseFields', 'isPrivateFile');
    form.set('useUniqueFileName', 'false');
    form.set('overwriteFile', 'true');
    try {
      const response = await fetcher(uploadUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(18_000),
        headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` }, body: form
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error('ImageKit upload failed');
      }
      const result = await response.json();
      if (typeof result.fileId !== 'string' || result.filePath !== path || result.isPrivateFile !== true) {
        throw new Error('ImageKit did not confirm a private upload');
      }
      return { id: result.fileId, path, type, size: bytes.length };
    } catch {
      throw new HttpError(502, 'Couldn’t store the card photos or voice note. Retry to finish saving.', 'media_upload_failed');
    }
  }

  async function send(req, res, asset) {
    const range = req.headers.range;
    let response;
    try {
      response = await fetcher(signedUrl(asset.path), {
        method: req.method, redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: range ? { Range: range } : undefined
      });
    } catch {
      throw new HttpError(502, 'The saved media is temporarily unavailable.');
    }
    if (![200, 206, 416].includes(response.status)) {
      await response.body?.cancel();
      throw new HttpError(response.status === 404 ? 404 : 502, 'The saved media could not be opened.');
    }
    const headers = {
      'Cache-Control': 'private, no-store',
      'Content-Type': asset.type
    };
    for (const name of ['Accept-Ranges', 'Content-Length', 'Content-Range']) {
      const value = response.headers.get(name);
      if (value && (name !== 'Content-Length' || !response.headers.has('Content-Encoding'))) headers[name] = value;
    }
    res.writeHead(response.status, headers);
    if (!response.body || req.method === 'HEAD') return res.end();
    await pipeline(response.body, res);
  }

  return { upload, send, signedUrl };
}
