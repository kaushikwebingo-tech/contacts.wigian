# Webingo Event Contacts

A phone-only app for scanning business cards at events and following up with attendees.

## Run the demo

Use Node.js 24 LTS.

```sh
npm ci
npm start
```

Open `http://localhost:3000` in a phone-emulated browser tab and tap **Try the demo**. Use **Scan card** to open the camera or choose a photo. The local demo starts with an empty attendee list and records simulated sends locally. The SQLite file defaults to `data/webingo.sqlite`. Desktop and tablet tabs show the phone-only screen.

For a physical phone, route the app through an HTTPS URL the phone can reach and set `APP_ORIGIN` to that origin. Camera and microphone APIs require a secure context. The app remembers the signed-in profile in the same browser with a rolling one-year cookie. The demo button signs in as Rishav Sadhu. To test another registered profile from a separate browser session, use `+919876501310` for Meera Das.

## Continue integration

Read [PLAN.md](PLAN.md) and then [STATUS.md](STATUS.md) for the accepted scope, phase status, and handoff. Use the [business API contract](API_CONTRACT.md) to build the three endpoints and the [VPS deployment guide](DEPLOYMENT.md) for server setup. Use [.env.example](.env.example) for configuration. Keep credentials in the server environment.

`server/business.mjs` is the adapter for the three business APIs. It exposes `profile(phone)`, `list(staff)`, `get(staff, id)`, `save(staff, contact, requestKey, voice, media)`, and `audio(staff, id)`. Configure the remote adapter with `BUSINESS_API_BASE_URL` (ending before `/v1`), optional `BUSINESS_API_TOKEN`, and `BUSINESS_API_PREVIEW=1` when testing against the live backend in local demo mode. When ImageKit is active, photos and voice bytes are uploaded to ImageKit privately and their references are sent to the business API; the app server also records file IDs and paths in SQLite for fast listing and secure signed playback.

The Gemini adapter makes one structured request for both photos. The 11za adapter uses the approved template, two placeholders (attendee name first, signed-in staff name second), optional `WA_MEDIA_URL` (`myfile`), and two configured buttons. Static URLs are the default. Set `WA_BUTTON_VALUES` when the approved template uses dynamic button values, `WA_PREVIEW=1` to enable live 11za sends in local preview mode, and match `WA_GREETING` to the approved copy using `{name}` and `{sender}`.

## Live Gemini testing

Set `GEMINI_API_KEY` in the server environment and restart the app. **Read card** calls Gemini with the captured or selected photos in both local and production modes. If the key is missing or no text is readable, the scanner shows an error and keeps the photos for retry. Use **Retake** or the upload icon to replace a photo. Set `GEMINI_MODEL` to override the default `gemini-3.1-flash-lite`.

The defaults suit the Gemini free tier. Keep `gemini-3.1-flash-lite`: it has the largest free daily quota of the current models. The server reads one card at a time. It spaces calls to `GEMINI_RPM` (default `12` per minute) and stops at `GEMINI_RPD` (default `450` per day, reset at midnight Pacific time). Both stay below the free quota with headroom. Check your project's real limits on the AI Studio rate-limit page and adjust these values. When Gemini reports a quota, the server stops calling it until the wait ends. Cards stay on the phone and are read automatically afterwards. A repeated read of the same photos reuses the earlier answer. When the main model is overloaded (HTTP 503 "high demand"), the server retries once with `GEMINI_FALLBACK_MODEL` (default `gemini-2.5-flash-lite`; set `none` to turn it off). If both are busy, it waits 20 s, then 40 s, 80 s, up to 5 minutes before calling Gemini again, and the phone retries on that schedule. Set `GEMINI_MEDIA_RESOLUTION=default` to use fewer tokens per image. Run `node --env-file=.env scripts/check-gemini.mjs card.jpg` to check the key, the model and a sample photo. Restart with `scripts/restart.sh` after changing these settings.

Tap **Scan card** to start the live camera. The first visit may prompt for camera permission. The red outline runs on the phone during the live preview. Use a flat surface and contrasting background. Tap **Take photo** after the outline settles. The app crops with a margin around the detected card and captures the full visible preview when detection is uncertain. The device's native camera fallback and file picker use the photo supplied by the phone.

Use synthetic cards for free-tier testing. Google's pricing page lists free-tier content as used to improve its products. For production contact data, review the service terms and configure the appropriate tier. [Gemini Flash-Lite pricing](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite#pricing) · [Gemini terms](https://ai.google.dev/gemini-api/terms)

## ImageKit storage

Set `MEDIA_STORAGE=imagekit`, `IMAGEKIT_URL_ENDPOINT`, and `IMAGEKIT_PRIVATE_KEY` in the server environment and restart the process. This configuration sends media on save in both app modes. Use synthetic data in demo mode. Set `MEDIA_STORAGE=local` for a demo that keeps voice notes in SQLite. Production ImageKit assets are scoped separately from application demo assets.

ImageKit receives each available side of the card and the optional voice remark as private files. Keep unnamed and named transformations for this collection restricted to the access policy you use for private files. The app signs requests on the server and checks the session and contact before serving photos and audio. Existing SQLite voice notes remain readable. Keep SQLite backed up alongside the ImageKit account, since SQLite links the private assets to their contacts.

Retrying an interrupted save reuses its confirmed uploads. A save that is permanently abandoned after an upload can leave private files under the app's ImageKit folder. Keep the original request key when retrying the contact write, and reconcile abandoned rows by folder and upload IDs before removing files.

## Target server

Run one Node process on loopback behind a staff-authenticated HTTPS reverse proxy or gateway. Supply `APP_ORIGIN` and `STAFF_PROXY_KEY` in production. The gateway must overwrite `X-Webingo-Proxy-Key` using the shared secret and `X-Webingo-Staff-Phone` using the authenticated staff number. The app binds the session to that identity and verifies the entered number without requesting an OTP. The production data adapter remains responsible for event scoping and record access.

Put SQLite on a persistent directory writable only by the service account and back it up with a SQLite-aware tool. The process uses SQLite for sessions and the message-send ledger. Set the proxy request-body limit to accommodate 7 MB submissions and the response timeout above the Gemini adapter's 35-second timeout.
