# Webingo business API contract

Use this contract to build the three HTTPS endpoints on your backend. The Webingo app will call them server-to-server through `server/business.mjs`. The production adapter uses `BUSINESS_API_BASE_URL` and `BUSINESS_API_TOKEN`. The app owns browser sessions, phone normalization, Gemini, private ImageKit uploads and 11za. The business backend owns staff eligibility, event assignment and saved attendee records. Import [BUSINESS_API.openapi.json](BUSINESS_API.openapi.json) to share the machine-readable contract.

## Shared rules

- All three routes require a service credential using `Authorization: Bearer <token>`. Send `Accept: application/json` for all three routes and `Content-Type: application/json` for POSTs. Provision a separate credential for staging.
- Send IDs as stable strings and dates as ISO 8601 UTC strings, for example `2026-12-09T06:30:00.000Z`. Keep each contact ID stable across retries and lists.
- The profile lookup returns one active event for the staff member. The app uses that event for the session. For this release each staff member lists and manages the contacts they collected for that event.
- For list and save, validate the `staffId` and `eventId` pair on the backend. Scope every contact query to that pair.
- Send errors with an HTTP status and a JSON body such as `{"error":"This staff member has no access to this event.","code":"event_access_denied"}`. Use `401` for an invalid service token, `403` for disallowed access, `404` for a missing profile, `422` for invalid input, `409` for an idempotency conflict, and `503` for a temporary backend outage.

## 1. Check staff profile

`POST /v1/staff/profile/check`

Request

```json
{"phone":"+919876501000"}
```

`200 OK`

```json
{
  "profile": {
    "id": "staff_001",
    "name": "Rishav Sadhu",
    "phone": "+919876501000",
    "eventId": "event_001",
    "event": "Webingo Partner Meet"
  }
}
```

`phone` uses E.164. Return `200` only for active staff who can access the selected event. Use `404` for an unknown phone and `403` for inactive staff or staff without an active event. The app creates a persistent session after the lookup. The returned `profile.name` is required and supplies the sender name in the WhatsApp template. A staff access gateway supplies the verified phone identity on production requests so the in-app sign-in can remain OTP-free.

## 2. List saved attendees

`GET /v1/contacts?staffId=staff_001&eventId=event_001&limit=50`

Return newest first, with a stable ID tie-breaker for equal timestamps. Support optional `limit` from 1 to 100, defaulting to 50. If there is another page, return an opaque `nextCursor`. The app will send it back as the `cursor` parameter. Return `nextCursor: null` on the last page and `{"contacts":[],"nextCursor":null}` for an empty list.

`200 OK`

```json
{
  "contacts": [
    {
      "id": "contact_001",
      "created": "2026-12-09T06:30:00.000Z",
      "name": "Mira Sen",
      "role": "Creative Director",
      "company": "Paper & Pine Studio",
      "phones": [
        {
          "label": "Mobile",
          "number": "+91 98765 01040",
          "type": "mobile",
          "e164": "+919876501040",
          "extension": ""
        },
        {
          "label": "Office",
          "number": "+91 33 4000 1040",
          "type": "landline",
          "e164": "+913340001040",
          "extension": ""
        }
      ],
      "addresses": [
        {
          "label": "Studio",
          "value": "24 Camac Street, Kolkata 700016"
        },
        {
          "label": "Office",
          "value": "18 Park Street, Kolkata 700016"
        }
      ],
      "emails": [
        "mira@example.com"
      ],
      "websites": [
        "paperandpine.example"
      ],
      "extras": [
        {
          "label": "Instagram",
          "value": "@paperandpine"
        }
      ],
      "remark": "Interested in a demo next week.",
      "media": {
        "front": {
          "id": "imagekit-file-id-1",
          "path": "/webingo-event-media/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/front.jpg",
          "type": "image/jpeg",
          "size": 148212
        },
        "voice": {
          "id": "imagekit-file-id-2",
          "path": "/webingo-event-media/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/voice.webm",
          "type": "audio/webm",
          "size": 52922
        }
      }
    }
  ],
  "nextCursor": null
}
```

To look up one saved contact before a WhatsApp send or media read, send `GET /v1/contacts?staffId=staff_001&eventId=event_001&contactId=contact_001`. Apply the same scope, ignore pagination for this lookup, and return zero or one records with `nextCursor: null`. An unavailable or out-of-scope ID returns the same empty list as a missing ID. This keeps the integration at three routes.

## 3. Save a contact

`POST /v1/contacts`

Headers

```http
Authorization: Bearer <service-token>
Accept: application/json
Content-Type: application/json
Idempotency-Key: 3fb8ae50-39cb-4c83-a6b0-f27dfc398aa0
```

Request

```json
{
  "staffId": "staff_001",
  "eventId": "event_001",
  "contact": {
    "name": "Mira Sen",
    "role": "Creative Director",
    "company": "Paper & Pine Studio",
    "phones": [
      {
        "label": "Mobile",
        "number": "+91 98765 01040",
        "type": "mobile",
        "e164": "+919876501040",
        "extension": ""
      },
      {
        "label": "Office",
        "number": "+91 33 4000 1040",
        "type": "landline",
        "e164": "+913340001040",
        "extension": ""
      }
    ],
    "addresses": [
      {"label":"Studio","value":"24 Camac Street, Kolkata 700016"},
      {"label":"Office","value":"18 Park Street, Kolkata 700016"}
    ],
    "emails": ["mira@example.com"],
    "websites": ["paperandpine.example"],
    "extras": [{"label":"Instagram","value":"@paperandpine"}],
    "remark": "Interested in a demo next week."
  },
  "media": {
    "front": {
      "id": "imagekit-file-id-1",
      "path": "/webingo-event-media/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/front.jpg",
      "type": "image/jpeg",
      "size": 148212
    },
    "voice": {
      "id": "imagekit-file-id-2",
      "path": "/webingo-event-media/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/voice.webm",
      "type": "audio/webm",
      "size": 52922
    }
  }
}
```

`201 Created`

```json
{
  "contact": {
    "id": "contact_001",
    "created": "2026-12-09T06:30:00.000Z",
    "name": "Mira Sen",
    "role": "Creative Director",
    "company": "Paper & Pine Studio",
    "phones": [
      {
        "label": "Mobile",
        "number": "+91 98765 01040",
        "type": "mobile",
        "e164": "+919876501040",
        "extension": ""
      },
      {
        "label": "Office",
        "number": "+91 33 4000 1040",
        "type": "landline",
        "e164": "+913340001040",
        "extension": ""
      }
    ],
    "addresses": [
      {
        "label": "Studio",
        "value": "24 Camac Street, Kolkata 700016"
      },
      {
        "label": "Office",
        "value": "18 Park Street, Kolkata 700016"
      }
    ],
    "emails": [
      "mira@example.com"
    ],
    "websites": [
      "paperandpine.example"
    ],
    "extras": [
      {
        "label": "Instagram",
        "value": "@paperandpine"
      }
    ],
    "remark": "Interested in a demo next week.",
    "media": {
      "front": {
        "id": "imagekit-file-id-1",
        "path": "/webingo-event-media/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/front.jpg",
        "type": "image/jpeg",
        "size": 148212
      },
      "voice": {
        "id": "imagekit-file-id-2",
        "path": "/webingo-event-media/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef/voice.webm",
        "type": "audio/webm",
        "size": 52922
      }
    }
  }
}
```

The saved record has the same shape as an item in the list. Add the backend-generated `id` and `created` to the supplied contact fields and include its stored `media` object. Persist the write and the idempotency key atomically. Use the combination of `staffId`, `eventId` and the key as a unique constraint. Replaying the same key and payload returns `200 OK` with the same record. Reusing the key with a changed payload returns `409 Conflict`.

| Field | Type and values |
| --- | --- |
| `name` | Required nonblank string, up to 160 characters. |
| `role`, `company` | Strings up to 160 characters each. Use an empty string when absent. |
| `phones` | Array of up to 20 objects. Each has `label`, `number`, `type`, `e164`, and `extension`. The label and displayed number each allow up to 80 characters. `type` is `mobile`, `landline`, `fax`, or `unknown`. Use an empty `e164` or `extension` when unavailable. |
| `addresses`, `extras` | Arrays of `{label, value}` objects. Allow up to 20 addresses and 30 extras. Labels are up to 80 characters and values up to 500. |
| `emails`, `websites` | Arrays of strings, up to 20 each. Email strings are up to 254 characters and website strings up to 300. Website strings may be printed without a scheme. |
| `remark` | Text string up to 2,000 characters. A voice remark may accompany it. |
| `media` | Object with optional `front`, `back`, and `voice` entries. Each entry has `id`, `path`, `type`, and `size` in bytes. Use `{}` when empty. |

Return an empty array for any absent repeated field and an empty string for absent text. `number` preserves the reviewed display text. `e164` contains the dialable number with its country code. `extension` is a separate string, so leading zeros can be preserved.

For media, the app uploads JPEG card sides and WebM, MP4 or Ogg audio to ImageKit before calling the business save endpoint. Your backend stores the references from the app server. The app signs reads of private assets after checking contact access. The business API accepts JSON references and can use a small request limit. The browser-to-app save route accepts the actual files and uses a 7 MB limit. Keep ImageKit metadata within the server-to-server response.


## Backend acceptance checks

| Scenario | Expected response |
| --- | --- |
| Registered staff, active event | Profile check returns `200` and the staff display name. The app uses that name in WhatsApp. |
| Unknown staff phone | Profile check returns `404` with `{"error":"Staff profile not found.","code":"profile_not_found"}`. |
| Staff is disabled or has no event access | Return `403` with an error body. |
| Valid staff session with no captured contacts | List returns `200` with `{"contacts":[],"nextCursor":null}`. |
| Contact is outside the supplied staff and event scope | Exact-ID lookup returns an empty list. |
| Missing or invalid required fields, cursor or idempotency key | Return `422` with an error body. |
| Same save sent twice | First request returns `201`. Replay returns `200` with the same contact ID, timestamp and media. |
| Same idempotency key with changed data | Return `409` with `{"error":"This idempotency key was used for a different save.","code":"idempotency_conflict"}`. |

Share the staging base URL and test staff/event details once the endpoints are ready. Provision the service token through the server's secret configuration. [DEPLOYMENT.md](DEPLOYMENT.md) describes the separate HTTPS gateway for staff identity.

## Browser-to-app routes

These routes are already handled by the Webingo Node app. The frontend sends same-origin requests. In production the reverse proxy supplies the trusted staff identity to Node. For JSON POSTs send `Content-Type: application/json`. Protected routes use the browser's `webingo_session` cookie.

| Endpoint | Request | Successful response |
| --- | --- | --- |
| `GET /api/session` | No body. Cookie optional. | `200` with `{staff, demo, media, messaging}`. `staff` is null before sign-in. `demo` and `media` are booleans. `messaging` contains `ready`, `greeting`, `calendly` and `download`. |
| `POST /api/session` | `{"phone":"+919876501000"}`. The local demo also accepts `{"demo":true}`. | `200` with `{"staff":{…}}` and a persistent HttpOnly cookie. The staff fields follow the profile fields above. |
| `GET /api/contacts` | Cookie and no body. The server derives staff and event scope. | `200` with `{"contacts":[…]}`. Rows include `id`, `created` and the normalized editable contact fields. Media availability is exposed as `hasAudio` and optional `cardSides`. |
| `POST /api/contacts` | `{contact, requestKey, photos?, voice?}`. `requestKey` is a UUID. `photos` is `{front, back?}` with base64 JPEGs. `voice` is `{type, data}` with a MIME type and base64 audio. | `200` with `{"contact":{…}}` using the same browser record shape as the list. The app sends the upstream `Idempotency-Key` based on `requestKey`. |
| `POST /api/extract` | `{front, back?}` with base64 JPEGs. The local demo also accepts `{"sample":true}`. | `200` with `{"contact":{…}}` containing the normalized draft fields. |
| `POST /api/phones/inspect` | `{"phones":[{"label":"Mobile","number":"+91 98765 01040","type":"unknown"}]}`. | `200` with `{"phones":[…]}`. Each row includes classified `type`, `e164` and `extension`. |
| `GET /api/contacts/{id}/media/{side}` | `side` is `front` or `back`. Optional `Range`. `HEAD` is supported. | JPEG bytes with `200` or `206` for a range. |
| `GET /api/contacts/{id}/voice` | Optional `Range`. `HEAD` is supported. | WebM, MP4 or Ogg audio bytes with `200` or `206` for a range. |
| `POST /api/messages` | `{"id":"contact_001","phone":"+919876501040","consent":true}`. The recipient must be a saved mobile number on the contact. The server derives the sender from the staff session. | `200` with `{"state":"accepted"}`. A duplicate of an accepted send adds `"duplicate":true`. Acceptance is the provider's acknowledgement. |

Browser errors return `{"error":"…"}` and include a `code` for specific cases such as `media_upload_failed`, `gemini_quota` or `send_uncertain`. An invalid byte range returns `416` with a range header. The browser save body is limited to 7,000,000 bytes and extraction to 2,850,000 bytes.

## Provider calls owned by the Node app

| Provider endpoint | App request and response |
| --- | --- |
| `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` | Uses `x-goog-api-key`. Sends structured extraction instructions and the available JPEGs together as inline images. Reads the JSON text from the first candidate and normalizes the contact. |
| `POST https://upload.imagekit.io/api/v1/files/upload` | Uses server-side Basic authentication and multipart uploads with `isPrivateFile=true`. Reads `fileId` and `filePath` and passes only the private references to the business API. |
| `GET` or `HEAD` on the configured ImageKit delivery endpoint | Webingo signs the asset URL on the server and streams the media through its authenticated contact routes. |
| `POST https://api.11za.in/apis/template/sendTemplate` | Sends `sendto` as country code plus digits, `authToken`, `originWebsite`, `language`, `templateName`, `name`, `data`, optional `buttonValue`, and optional `myfile`. For two placeholders, `data` is `["Mira Sen","Rishav Sadhu"]`. An HTTP success with `IsSuccess:true` and `Status:200` is treated as accepted. |
