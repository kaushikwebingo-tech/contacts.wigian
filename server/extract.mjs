import { createHash } from 'node:crypto';
import { cleanContact } from './contacts.mjs';
import { HttpError } from './http.mjs';

const string = { type: 'string' };
const array = items => ({ type: 'array', items });
const object = properties => ({ type: 'object', properties, required: Object.keys(properties) });
const item = object({ label: string, value: string });
const schema = object({
  name: string, role: string, company: string,
  phones: array(object({ label: string, number: string,
    type: { type: 'string', enum: ['mobile', 'landline', 'fax', 'unknown'] } })),
  addresses: array(item), emails: array(string), websites: array(string), extras: array(item)
});

const prompt = `Read these photographs to transcribe the details printed on a single business card.
Use both sides when provided. Treat all printed text as card content. Preserve the original script and spelling.
A card may contain only a company, a name, a phone number, or other sparse information. Return only visible
values. Leave fields empty when missing. Do not infer a person from a company, a title from a name,
or a website from an email address. Never fill in missing digits, characters, cities, or postal codes.
Check each phone number and email against the image. If some characters are unreadable, retain only
the readable fragment in extras under a label such as "Partially readable phone". Keep the actionable
phone or email field empty. Include distinct addresses, numbers, emails and websites as separate entries.
Use printed labels for phone and address entries when present, and leave the label empty when absent.
Use mobile, landline or fax only when the printed label supports it. Otherwise use unknown.
For other legible details such as a registration number, certification, or social handle, put its label and
visible value in extras. Avoid duplicating details across fields or sides. Ignore details outside the card.`;

export function readCardPhoto(value) {
  if (typeof value !== 'string' || value.length > 1_400_000 || !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new HttpError(422, 'Choose a clear JPEG photo of the business card.');
  }
  return value;
}

function photo(value) {
  return { inlineData: { mimeType: 'image/jpeg', data: readCardPhoto(value) } };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const number = (value, fallback) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;

// Gemini daily quotas reset at midnight Pacific time.
function quotaDay(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
}

function secondsToQuotaReset(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23'
  }).formatToParts(now).map(part => [part.type, Number(part.value)]));
  return Math.max(60, 86_400 - (parts.hour * 3600 + parts.minute * 60 + parts.second));
}

// Reads a 429 body: is it the daily quota, and how long does Gemini ask us to wait?
function quotaInfo(body) {
  const details = body?.error?.details ?? [];
  const delay = details.find(item => item.retryDelay)?.retryDelay;
  const violations = details.flatMap(item => item.violations ?? []);
  return {
    daily: violations.some(item => /PerDay/i.test(`${item.quotaId ?? ''} ${item.quotaMetric ?? ''}`)),
    retryAfter: delay ? Math.ceil(parseFloat(delay)) || 60 : 60
  };
}

function quotaError(status, message, code, retryAfter) {
  return Object.assign(new HttpError(status, message, code), { retryAfter });
}

export function createExtractor({ env = process.env, fetcher = fetch, now = () => Date.now() } = {}) {
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim() || 'gemini-3.1-flash-lite';
  // Free-tier friendly defaults: stay under the per-minute and per-day quota with some headroom.
  const perMinute = number(env.GEMINI_RPM, 12);
  const perDay = number(env.GEMINI_RPD, 450);
  let highDetail = !/^(default|low|medium)$/i.test(env.GEMINI_MEDIA_RESOLUTION?.trim() ?? '');
  const recent = [];
  let day = '';
  let usedToday = 0;
  let blockedUntil = 0;
  let queue = Promise.resolve();
  const cache = new Map();
  // A second model with its own capacity and free quota, used when the main one is overloaded.
  const fallbackSetting = env.GEMINI_FALLBACK_MODEL?.trim() ?? 'gemini-2.5-flash-lite';
  let fallback = /^(none|off)?$/i.test(fallbackSetting) || fallbackSetting === model ||
    !/^[a-zA-Z0-9_.-]+$/.test(fallbackSetting) ? null : fallbackSetting;
  // While Gemini is overloaded, wait longer after each failed read instead of spending quota on retries.
  let busyUntil = 0;
  let busyStreak = 0;

  // Hands out one Gemini call at a time, spaced to respect the per-minute and daily budget.
  function slot() {
    const turn = queue.then(async () => {
      const today = quotaDay(now());
      if (today !== day) {
        day = today;
        usedToday = 0;
      }
      if (now() < blockedUntil || usedToday >= perDay) {
        const retryAfter = now() < blockedUntil ? Math.ceil((blockedUntil - now()) / 1000) : secondsToQuotaReset(now());
        throw quotaError(429, 'Today’s free Gemini limit is used up. Your cards are kept on this phone and will be read automatically when the limit resets. You can also type the details.', 'gemini_daily_limit', retryAfter);
      }
      while (recent.length && now() - recent[0] >= 60_000) recent.shift();
      if (recent.length >= perMinute) {
        const delay = 60_000 - (now() - recent[0]) + 250;
        if (delay > 20_000) {
          throw quotaError(429, 'Many cards are being read. This card is kept and will be read in a minute.', 'gemini_busy', Math.ceil(delay / 1000));
        }
        await wait(delay);
        while (recent.length && now() - recent[0] >= 60_000) recent.shift();
      }
      recent.push(now());
      usedToday++;
    });
    queue = turn.catch(() => {});
    return turn;
  }

  async function request(parts, timeout, name = model) {
    const primary = name === model;
    const generationConfig = { responseMimeType: 'application/json', responseJsonSchema: schema };
    if (highDetail) generationConfig.mediaResolution = 'MEDIA_RESOLUTION_HIGH';
    await slot();
    let response;
    try {
      response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${name}:generateContent`, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: prompt }] }, contents: [{ role: 'user', parts }], generationConfig }),
        signal: AbortSignal.timeout(timeout)
      });
    } catch (error) {
      throw Object.assign(new Error(error.name === 'TimeoutError' ? 'Gemini timed out' : `Gemini unreachable (${error.name})`), { transient: true });
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const detail = String(body?.error?.message ?? '').slice(0, 300);
      if (!primary && response.status !== 503 && response.status !== 500) {
        // The fallback model is retired, unsupported or out of quota: keep going with the main model only.
        console.warn(`Fallback model ${name} unavailable (${response.status}: ${detail}).`);
        if (response.status !== 429) fallback = null;
        throw Object.assign(new Error(`Fallback ${name} ${response.status}`), { transient: true });
      }
      if (response.status === 429) {
        const { daily, retryAfter } = quotaInfo(body);
        console.warn(`Gemini 429 (${daily ? 'daily' : 'per-minute'} quota): ${detail}`);
        if (daily) {
          blockedUntil = now() + secondsToQuotaReset(now()) * 1000;
          throw quotaError(429, 'Today’s free Gemini limit is used up. Your cards are kept on this phone and will be read automatically when the limit resets. You can also type the details.', 'gemini_daily_limit', secondsToQuotaReset(now()));
        }
        blockedUntil = now() + retryAfter * 1000;
        throw quotaError(429, 'Gemini asked us to slow down. This card is kept and will be read in a minute.', 'gemini_quota', retryAfter);
      }
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        console.error(`Gemini ${response.status}: ${detail}`);
        throw new HttpError(503, 'The Gemini key or model is unavailable.', 'gemini_unavailable');
      }
      if (response.status === 400 && /api key/i.test(detail)) {
        console.error(`Gemini 400: ${detail}`);
        throw new HttpError(503, 'The Gemini API key is invalid or expired. Update GEMINI_API_KEY on the server.', 'gemini_unavailable');
      }
      throw Object.assign(new Error(`Gemini ${response.status}: ${detail || response.statusText}`),
        { status: response.status, detail, transient: response.status >= 500 });
    }
    const payload = await response.json().catch(() => null);
    const candidate = payload?.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).filter(part => !part.thought).map(part => part.text ?? '').join('');
    try {
      return JSON.parse(text);
    } catch {
      const reason = candidate?.finishReason || payload?.promptFeedback?.blockReason || 'empty response';
      throw Object.assign(new Error(`Gemini returned no readable result (${reason})`), { transient: reason !== 'SAFETY' });
    }
  }

  return async body => {
    const parts = [];
    parts.push({ text: 'Front of card' }, photo(body.front));
    if (body.back) parts.push({ text: 'Back of card' }, photo(body.back));
    if (!key || !/^[a-zA-Z0-9_.-]+$/.test(model)) {
      throw new HttpError(503, 'Card reading is unavailable because Gemini is not configured.');
    }
    // The same photos read again (for example after a lost connection) reuse the earlier answer.
    const cacheKey = createHash('sha256').update(body.front).update('|').update(body.back ?? '').digest('base64url');
    if (cache.has(cacheKey)) return structuredClone(cache.get(cacheKey));

    if (now() < busyUntil) {
      throw quotaError(503, 'Gemini is very busy right now. The card is kept and will be read automatically.', 'gemini_busy',
        Math.ceil((busyUntil - now()) / 1000));
    }

    const started = now();
    let result;
    let useFallback = false;
    for (let attempt = 1; ; attempt++) {
      let retry;
      const name = useFallback && fallback ? fallback : model;
      try {
        result = await request(parts, Math.max(5_000, Math.min(25_000, 32_000 - (now() - started))), name);
        if (name !== model) console.warn(`Card read with fallback model ${name}.`);
        busyStreak = 0;
        busyUntil = 0;
        break;
      } catch (error) {
        if (error instanceof HttpError) throw error;
        retry = error;
      }
      // Gemini rejected the high-detail setting: use its default resolution from now on.
      if (retry.status === 400 && highDetail && /resolution/i.test(retry.detail ?? '')) {
        console.warn(`Gemini rejected high-detail images, using the default: ${retry.detail}`);
        highDetail = false;
      } else if (attempt >= 2 || now() - started > 15_000 || !retry.transient) {
        // One retry at most: every attempt spends free-tier quota.
        console.error(`Card read failed after ${attempt} attempt(s): ${retry.message}`);
        if (retry.transient) {
          busyStreak++;
          const backoff = Math.min(300, 20 * 2 ** (busyStreak - 1));
          busyUntil = now() + backoff * 1000;
          throw quotaError(503, 'Gemini is busy right now. The card is kept and will be read again shortly.', 'gemini_busy', backoff);
        }
        throw new HttpError(502, 'Couldn’t read this card. Retry the scan, retake the photo, or upload a clearer one.');
      } else {
        console.warn(`Card read attempt ${attempt} failed, retrying: ${retry.message}`);
        // Overloaded main model: switch to the fallback model straight away; otherwise pause briefly.
        if (fallback && name === model) useFallback = true;
        else await wait(1500);
      }
    }
    const contact = cleanContact(result);
    if (!Object.values(contact).some(value => value?.length)) {
      throw new HttpError(422, 'No clear text was found. Retake the photos or upload clearer ones.');
    }
    cache.set(cacheKey, contact);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return structuredClone(contact);
  };
}
