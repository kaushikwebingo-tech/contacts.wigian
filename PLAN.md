# Webingo Event Contacts

Read this plan, then [STATUS.md](STATUS.md), before changing code. The phases and acceptance criteria below define the current scope. When a requirement or contract changes, record the change and reason in the plan and update the status in the same work. Before starting shared work, record the phase and files you own in the status. Keep overlapping changes coordinated and leave an exact resume point, checks run, and unresolved inputs.

## Product flow

1. Open on a phone. Sign in using a mobile number without OTP. Check the number against a pre-created staff profile and keep sign-in across browser visits. Use a rolling persistent session with no in-app sign-out action. Open the captured attendee list for that staff profile and event scope when available. Search by name, company, or number. Open a contact to read its details and follow up.
2. Tap **Scan business card** above the list. Open the camera on entry, then again when continuing to the back or retaking a side. Capture the front, then the back with the phone camera. Detect all four card edges locally, show the detected card with a red outline, and crop around it with a small margin when the user taps the shutter. Keep the alignment guide available when detection is uncertain. Retake either side from the preview, use the header upload icon to pick a photo, or skip an empty back. The back arrow returns to the preceding capture step. Preserve the captured images during retakes, navigation between sides, and extraction retries.
3. Compress photos on the phone. Send the front and back in one authenticated request. Gemini reads the images and maps printed text into a structured response. Blank or uncertain fields stay editable. The app suggests phone types using explicit card labels and number metadata. The user can correct the type.
4. Preview and edit the name, designation, company, any number of phone numbers, addresses, emails, websites, and labeled extra fields. Add or remove entries. Add a text remark, record a voice remark, or include both. Play back or remove the voice remark before saving. Save once and return the saved contact to the list in the same page session. Keep the entire draft on recoverable failures.
5. Open a landline with the phone dialer. Offer WhatsApp beside each eligible mobile number. Before sending, show the recipient, message preview, and buttons and let the staff member confirm the recipient agreed to the follow-up. An unsaved preview offers **Save and send**. Send only through 11za, with duplicate-send protection and clear accepted, failed, or uncertain states. Allow calling validated ambiguous numbers. Allow WhatsApp for an ambiguous numbering plan after the user marks it as mobile. Keep fax as data.
6. Send the approved personalized greeting and two template URL buttons. Proposed copy is “Hi {{1}}, this is {{2}} from Webingo. It was great meeting you at the event.” Use the attendee’s reviewed name for the first variable and the signed-in staff profile name for the second. The button labels are **Schedule a meeting** and **Download browser**. The Calendly event-type link opens booking. The download link opens the product download. URLs may be static in the approved template or supplied in the order required by 11za. Use a reusable Calendly event-type URL so each recipient can book independently. The supplied Calendly MCP guide applies to apps that read or manage calendars. This flow opens the hosted booking page, so it does not need Calendly OAuth or MCP.

## Architecture and design

- Node.js 24 LTS, native HTTP and fetch, and SQLite on a persistent disk. Serve a same-origin, plain JavaScript app with no frontend framework or build step. Keep the phone-number parsing metadata on the server. Use HTML, CSS, and a small set of local interface icons. Deploy one app process behind HTTPS on the user's server.
- Enforce phone-only access with server and browser device checks. iPhone and Android phone browsers are supported. Desktop and known tablets receive a dedicated unsupported screen. This usability gate is separate from access control. A number and profile lookup alone do not verify possession. Put production behind staff-only access with an identity scope appropriate to the data. Login has no OTP in the app. Use server sessions, request checks, rate limits, and expiring cookies. Live mode must never fall through to demo data.
- Use the Webingo website’s navy, royal blue, and violet palette with white surfaces with scan-led navigation, safe-area insets, high contrast, sized touch targets, native inputs, and clear progress and retry states. Keep card and audio processing lazy. Avoid full-page navigation after sign-in. Store in-progress photos and audio in page memory. Clear in-memory contact data if the app session becomes unavailable. Send compressed photos to Gemini for extraction. When staff save a contact, store the available card sides and voice remark privately in ImageKit and link the assets to that contact. Draft captures stay in page memory until save.
- Canonical contact uses strings for name, role, and company, and arrays for phones ({label, number, type, e164}), addresses ({label, value}), emails, websites, and extra fields ({label, value}). Store text and optional recorded audio in the remark. Return a stable contact ID and created timestamp. The server validates and maps this shape for actual upstream contracts. International numbers are supported. For unprefixed numbers the configured starting country is India. The form accepts up to 20 entries per standard repeated field and 30 extra items. Voice notes are capped at one minute.
- Build and verify using synthetic demo records until live inputs are available. All app scans require real captured or selected photos and a configured Gemini key. Keep fixtures in tests. Show recognized fields in editable review and offer controls to add omitted details. Gemini reads and structures the card in one pass to avoid a separate OCR runtime. Configure its model and key only on the server. The 11za server adapter uses the documented sendTemplate endpoint with the two names in an ordered data array. The buttons use static URLs by default, with optional dynamic values for a matching template. Show provider acceptance as “accepted”, with delivery verification outside the first release.

## Phases

| Phase | Work | Done when |
| --- | --- | --- |
| 1 | Plan, project foundation, device gate, session, design system and attendee list. | Phone flow loads, desktop/tablet shows the restriction, demo sign-in and list work without reloading. |
| 2 | Card photography, compression, extraction adapter, and dynamic editor with phone classification. | Front and back are independently retakable, two addresses and three numbers survive review, photo upload works from the header, and extraction failure preserves photos. The red outline aligns with the card and falls back to the guide when the frame is uncertain. Use labeled sample cards to measure field accuracy before an accuracy claim. Gemini is live-verified once a key is configured. |
| 3 | Remarks, save, and contact details. | Typed and recorded remarks can be reviewed, saved, and reopened. Retry uses the same key, and the list updates without duplicate entries. |
| 4 | 11za template, eligibility, and both URL buttons. | Demo verifies the send path. Live verification requires an approved template, links, and a consented test recipient. Failure and uncertain response states are visible and do not automatically resend. |
| 4A | Store card photos and voice remarks in ImageKit. | Verify WebM, MP4 and Ogg audio, private uploads, staff-only reads, byte-range playback, and recovery after a partial upload failure. |
| 5 | Map and verify the three real business APIs. | Confirm profile authorization and event scope, list query and pagination, save mapping and idempotency, voice upload/storage format and retrieval, success/error samples, and timeouts. Map private media references into the save payload if the upstream API supports them. The app maintains its own reference index for secure playback. Run the signed-in flow against a test environment. |
| 6 | Release verification and handoff. | Verify on real iPhone Safari and Android Chrome, including capture, microphone, flaky network, and 320–480px layouts. Verify desktop/tablet blocking, staff access boundary, HTTPS, live Gemini/11za, operations and persistent storage on the target host. |

## Scan accuracy acceptance

Evaluate the original Gemini output before staff edits. Compare it with labeled sample cards. Include front-only and two-sided cards, dark cards, glossy prints, different scripts, small text, multiple numbers and multiple addresses. Record exact match rate for names, companies, phone digits and emails, count missing or extra values, and measure retake rate and latency on real iPhone and Android devices. Treat 99% as a target to measure on the labeled sample.

## Business API and deployment handoff

[API_CONTRACT.md](API_CONTRACT.md) defines the three app-server-to-backend routes, and [DEPLOYMENT.md](DEPLOYMENT.md) covers the VPS. The contract scopes records to the collecting staff member and one active event, carries private ImageKit references, and uses the attendee-list route for a single-record lookup. The app adapter will be implemented against the staging backend.

## Inputs for live integration

- Profile check, attendee list, and save endpoints. Provide methods, authentication, sample request and success/error responses, how attendee data is scoped, pagination, and how the save API handles retry keys and voice remarks.
- Gemini API key and optional preferred model. Supply API secrets through the server environment or an approved secrets channel.
- 11za token/origin, approved template name, language, placeholder order, two URL button types/order, and a consented test number. Provide the reusable Calendly event URL and browser download URL.
- Target HTTPS domain and how staff-only access is provided. App-side sign-in stays phone-only.

## Decision log

- 2026-12-09 — New local project in the supplied workspace for the user's own server. Seeded synthetic contacts for review while contracts are pending. Production uses explicit adapter interfaces and no demo fallback.
- 2026-12-09 — Use Gemini's combined image reading and structured extraction, honor a front-only card when the back is blank, and verify the personalized message before the explicit send action.

- 2026-12-09 — Add ImageKit media storage using the supplied account. Save available card sides and audio only on contact save. Use private assets, server-only signing and app-session checks on reads. Keep existing local voice notes readable.
- 2026-12-09 — Reviewed the supplied Calendly MCP guide. Use a reusable Calendly event-type URL for invitee self-scheduling. Direct Calendly booking and OAuth are outside this flow.

- 2026-12-09 — Add a local live red outline and padded crop to clarify what Gemini will read. Keep capture manual. Allow Gemini QA with synthetic cards before the business APIs are connected.

- 2026-12-09 — Personalize the sender from the registered, signed-in staff profile. Remove in-app sign-out and replace the 12-hour expiry with a rolling one-year session, subject to browser cookie retention and staff access.

- 2026-12-09 — Integrate the live Wigian business REST API (`https://api.wigian.in`) and `webingo_event_followup` 11za template. Extend `server/business.mjs` to support both the documented contract and the live Wigian envelopes (`profile.event` object, nested `{id, staffId, eventId, contact, media, created}` records, `404` single-lookup miss, `400` validation errors, optional bearer token, and `BUSINESS_API_PREVIEW=1` for local live testing). Extend `server/whatsapp.mjs` with `WA_MEDIA_URL` (`myfile` header image), `WA_BUTTON_VALUES` fallback for preview links, and `WA_PREVIEW=1`.

- 2026-12-09 — Remove sample card responses and seeded attendee fixtures. Open the camera when entering the scanner and keep the full preview when its edges are uncertain. Surface only extracted values for review.

- 2026-12-09 — Place Retake over each photo preview and photo upload in the scan header. Use the back arrow to move between scan steps and exit or return to the contact draft. Remove the manual-entry action from scan screens.

## Provider references

- [Gemini image understanding](https://ai.google.dev/gemini-api/docs/image-understanding)
- [Gemini REST generation reference](https://ai.google.dev/api/generate-content)
- [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output)
- [11za API collection](https://documenter.getpostman.com/view/18616888/2s93m1ZPvX)
- [11za example with body and URL buttons](https://www.postman.com/engees11zateam/11za/request/x733txp/send-body-dynamic-value-with-button-dynamic-url-template)
- [ImageKit upload API](https://imagekit.io/docs/api-reference/upload-api)
- [ImageKit private files and signed URLs](https://imagekit.io/docs/media-delivery-basic-security)
