export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

export async function readJson(req, limit = 32_768) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected a JSON request.');
  }
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw new HttpError(413, 'This upload is too large.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) {
      req.resume();
      throw new HttpError(413, 'This upload is too large.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch {
    // Treat malformed JSON and non-object JSON alike.
  }
  throw new HttpError(400, 'The request could not be read.');
}

export function isPhone(headers) {
  const ua = headers['user-agent'] ?? '';
  return /iPhone|iPod|Android.+Mobile|Windows Phone|Mobile.+Firefox/i.test(ua)
    && !/iPad|Tablet/i.test(ua);
}

export function enforceOrigin(req, origin) {
  const inferred = new URL(origin || `http://${req.headers.host}`).origin;
  if (req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && req.headers.origin !== inferred)) {
    throw new HttpError(403, 'Open the app directly and try again.');
  }
}

export function createRateLimiter() {
  const entries = new Map();
  let nextCleanup = 0;
  return (key, limit, windowMs) => {
    const now = Date.now();
    if (now >= nextCleanup) {
      for (const [id, item] of entries) if (item.until <= now) entries.delete(id);
      nextCleanup = now + 60_000;
    }
    let entry = entries.get(key);
    if (!entry || entry.until <= now) {
      if (entries.size >= 8_000) throw new HttpError(429, 'Please wait a moment and try again.');
      entry = { count: 0, until: now + windowMs };
      entries.set(key, entry);
    }
    if (++entry.count > limit) throw new HttpError(429, 'Too many requests. Please try again shortly.');
  };
}
