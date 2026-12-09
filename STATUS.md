# Implementation status

Updated 2026-12-09. Start with [PLAN.md](PLAN.md).

| Phase | State | Handoff |
|---|---|---|
| 1. Foundation and list | Demo verified | Node server, phone-only access, no-OTP session, attendee list and search. |
| 2. Capture and extraction | Auto camera and real OCR verified in browser | Front, back and retake open the camera. Review shows detected editable fields and a way to add missing details. Field accuracy on a representative set and physical-device checks remain pending. |
| 3. Remarks and save | Demo verified, live pending | Text and recorded remarks, save, duplicate-request protection, and saved contact details. Production audio and idempotency depend on the save API contract. |
| 4. WhatsApp and links | Configured for live preview; consented test send pending | `WA_AUTH_TOKEN`, `WA_ORIGIN_WEBSITE`, `webingo_event_followup` (`en`), `buttonValue`, `WA_MEDIA_URL` (`myfile`), and `WA_PREVIEW=1` configured in `.env`. Live send verification on a consented test number remains pending. |
| 4A. ImageKit media | Live storage verified | The configured ImageKit account accepted synthetic JPEG, WebM, MP4 and Ogg uploads. The app saves private media on contact save and serves it through authenticated contact routes. |
| 5. Business APIs | Live Wigian REST API integrated | `server/business.mjs` wired to `https://api.wigian.in` (`BUSINESS_API_PREVIEW=1` in `.env`). Verified live profile check (`+919876501000`, `+919820631000`, `404` miss), list, idempotent save/replay, and single lookup. |
| 6. Release | Local checks passed, device and deployment checks pending | Test real iPhone Safari and Android Chrome. Verify HTTPS staff gateway, persistent storage, live APIs and providers on the target host. |

## Verified

- Scanning takes input only from the captured or chosen photos. Removed the runtime sample-card action and response. The local attendee list no longer seeds sample contacts and hides previously generated seed records. The live business API remains the source for the deployed attendee list.
- Chromium and WebKit phone profiles with simulated camera input verified automatic camera opening. Chromium also covered retake, permission denial, photo fallback and preserving photos after a read failure.
- Live Gemini read a sparse card (company and labeled custom ID), a two-sided card (three numbers and two addresses), and rejected a blank image. An end-to-end Chromium test verified that the sparse result had no invented fields, review accepted edits, and the saved record displayed the corrected value.

- Integrated `https://api.wigian.in` in `server/business.mjs` and verified live profile lookup (`+919876501000` -> Event Staff, `+919820631000` -> John Doe, unknown phone -> 403/404), scoped contact list, single-record lookup (`200` and `404`), and idempotent save/replay.
- Added `WA_MEDIA_URL` (`myfile`), `buttonValue` preview link fallback, `WA_PREVIEW=1`, and `BUSINESS_API_PREVIEW=1`; configured `webingo_event_followup`, `language=en`, `buttonValue=["https://webingo.in/","https://webingo.in/"]`, `WA_MEDIA_URL`, `WA_AUTH_TOKEN`, and `WA_ORIGIN_WEBSITE` in `.env` and verified `messaging.ready === true` and `messaging.live === true` on `GET /api/session`.
- `npm test` passed all 10 unit/integration tests after the final edits.
- Updated the mobile theme to match the supplied Webingo website screenshot. The palette uses navy, royal blue, violet and white. The app header uses the supplied Webingo logo with the surrounding whitespace cropped in the layout. Checked the updated sign-in, attendee list, scan, review, and WhatsApp preview in mobile Chromium at 320 and 390 pixels.

- Registered demo profiles have distinct names and mobile numbers. The app denies unknown numbers, removes the in-app sign-out control, and renews the browser session across visits. Tests verify the cookie and that 11za receives the attendee name followed by the staff profile name. Chromium confirmed the same account reopened in a new tab and both preview flows used its name. Live 11za approval and send remain pending.
- The local red outline matched straight, angled, and dark synthetic cards and skipped empty or undersized scenes. Chromium with a simulated phone camera outlined both sides, captured the padded crop, and opened editable review. Hardware and real lighting checks remain pending.
- Tests verify that photos are required, missing credentials return a configuration error, and Gemini quota errors remain visible. The local key is configured via the ignored `.env`. Live Gemini matched all 11 expected values on a two-sided synthetic card, including three numbers, two addresses, and a social handle. A second test in mobile Chromium uploaded an angled, small-print synthetic card and matched all seven expected fields in the editable preview. The two live requests completed in 2.5 and 2.2 seconds. These smoke tests do not establish production accuracy.
- ImageKit accepted front/back JPEGs and voice notes with private-file settings. Live tests confirmed that original unsigned URLs were blocked and signed reads supported byte ranges. A mobile Chromium test saved and reopened both photos and played the WebM recording. Separate live checks covered MP4 and Ogg byte ranges. Synthetic test files were removed.
- The ImageKit regression test covers partial upload failure, retry after server restart, one contact per request key, and denial of another staff member's media request.
- `npm test` covers staff isolation, idempotent contact saves and simulated sends, and request/response contracts using synthetic Gemini and 11za responses.
- Chromium with an Android phone profile exercised login, list and search, landline dialing link, camera and file capture, both sides and retry, editing repeated fields, voice recording and byte-range playback, save, WhatsApp consent and simulated send, and session restoration. Camera and microphone supplied simulated media.
- WebKit with an iPhone 13 profile passed phone sign-in, photo upload, blank-back skip, editor layouts at 320–480 CSS pixels, save, and reopening contact details.
- Verified desktop and tablet restriction screens, no horizontal overflow in the attendee list at 320, 360, 390, 430 and 480 CSS pixels. Live providers and physical devices remain to be tested.

## Ownership and resume point

The [VPS deployment guide](DEPLOYMENT.md) documents the Node service, HTTPS proxy and staff identity handoff. No VPS deployment has been performed.

The initial implementation runs in the local workspace with `BUSINESS_API_BASE_URL=https://api.wigian.in`, `BUSINESS_API_PREVIEW=1`, `GEMINI_API_KEY`, `MEDIA_STORAGE=imagekit`, and live 11za preview (`WA_PREVIEW=1` with `WA_AUTH_TOKEN` and `WA_ORIGIN_WEBSITE`) configured in `.env`. Live WhatsApp delivery check on a consented test number and deployment to the VPS (`APP_MODE=production`, HTTPS domain, and staff access gateway) remain pending.

Before production, confirm the target HTTPS domain and the staff access gateway. The gateway identity binds the no-OTP session to a staff number. The production business adapter requires the configured HTTPS base URL and service token. The current template uses two name placeholders, attendee first and staff profile second. Confirm the approved copy and ordered button values before enabling sends.

Run locally with `npm ci`, then `npm start`. See [README.md](README.md) for the demo and configuration.
