import { HttpError } from './http.mjs';

const signatures = {
  'audio/webm': data => data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  'audio/mp4': data => data.toString('ascii', 4, 8) === 'ftyp',
  'audio/ogg': data => data.toString('ascii', 0, 4) === 'OggS'
};

export function readVoice(voice) {
  if (!voice) return null;
  const type = typeof voice.type === 'string' ? voice.type.split(';')[0].trim().toLowerCase() : '';
  const allowed = Object.hasOwn(signatures, type) ? signatures[type] : null;
  if (!allowed || typeof voice.data !== 'string' || voice.data.length > 3_733_336 || !/^[A-Za-z0-9+/]+={0,2}$/.test(voice.data)) {
    throw new HttpError(422, 'The voice note format or size is unsupported. Record a shorter note or use text.');
  }
  const data = Buffer.from(voice.data, 'base64');
  if (data.length > 2_800_000 || !allowed(data)) throw new HttpError(422, 'The voice note could not be read.');
  return { bytes: data, type };
}

export function sendVoice(req, res, voice) {
  if (!voice?.audio) throw new HttpError(404, 'Voice note not found.');
  const data = voice.audio;
  const common = { 'Content-Type': voice.audio_type, 'Accept-Ranges': 'bytes' };
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] ? Number(match[1]) : Math.max(0, data.length - Number(match?.[2]));
    const finish = match?.[1] && match[2] ? Math.min(data.length - 1, Number(match[2])) : data.length - 1;
    if (!match || !Number.isSafeInteger(start) || start > finish || start >= data.length) {
      res.writeHead(416, { ...common, 'Content-Range': `bytes */${data.length}` });
      return res.end();
    }
    res.writeHead(206, { ...common, 'Content-Length': finish - start + 1,
      'Content-Range': `bytes ${start}-${finish}/${data.length}` });
    return res.end(req.method === 'HEAD' ? undefined : data.subarray(start, finish + 1));
  }
  res.writeHead(200, { ...common, 'Content-Length': data.length });
  return res.end(req.method === 'HEAD' ? undefined : data);
}
