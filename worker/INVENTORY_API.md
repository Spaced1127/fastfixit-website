# For-sale inventory API

Served by the same Worker as the repair form, at `https://api.fastfixitelectronics.com`
(the site reads it as `window.FFI_CONFIG.apiBase`). All bodies are JSON. Every
response is `{ "ok": true, ... }` or `{ "ok": false, "error": "Message a person can read" }`.

## Item shape

```json
{
  "id": "k3x9p2",                 // short random id, also used as #k3x9p2 on the page
  "title": "PS5 Disc Edition (CFI-1215A)",
  "platform": "PlayStation",      // free text, max 40
  "condition": "Refurbished",     // free text, max 40
  "price": 349,                   // whole dollars
  "warrantyDays": 90,             // 0 = no warranty
  "description": "New HDMI port, fresh thermal paste, fans cleaned. Tested 24 hours.",  // max 2000, plain text, newlines allowed
  "includes": "Controller, power cable, HDMI cable",  // max 300
  "status": "available",          // available | hold | sold | hidden
  "photos": ["https://api.fastfixitelectronics.com/inventory/photo/ph_ab12cd34"],  // first = cover
  "sort": 0,                      // lower shows first (admin only field, also returned publicly)
  "createdAt": "2026-12-14T03:00:00.000Z",
  "updatedAt": "2026-12-14T03:00:00.000Z",
  "soldAt": null
}
```

## Public

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/inventory` | — | `{ ok, items }`: available + hold items, plus items sold in the last 14 days. Never hidden. Sorted: available/hold first by `sort` then newest, sold last. Cached ~60 s. |
| GET | `/inventory/photo/:key` | — | The image bytes, `Cache-Control: public, max-age=31536000, immutable`. |
| POST | `/inventory/hold` | `{ itemId, name, phone, email, contact: "text"\|"call"\|"email", message, turnstileToken, website, startedAt }` | `{ ok, reference }` — reference like `H-7Q2K9`. Requires name + (phone or email). 409 `{ok:false,error}` if the item isn't available. Honeypot `website` / `startedAt` (< 2 s) are accepted silently. Same per-connection rate limit as the repair form. Emails the shop. Does NOT change the item's status: the owner marks it "hold" from admin. |

## Admin (header `Authorization: Bearer <ADMIN_TOKEN>`)

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/admin/inventory` | — | `{ ok, items, holds }` — all items including hidden (photos as `[{ key, url }]`), and hold requests newest first: `{ reference, itemId, itemTitle, name, phone, email, contact, message, status: "new"\|"done", createdAt }` |
| POST | `/admin/inventory` | item fields (no id/photos) | `{ ok, item }` |
| PATCH | `/admin/inventory/:id` | any item fields | `{ ok, item }` (setting status "sold" sets `soldAt`) |
| DELETE | `/admin/inventory/:id` | — | `{ ok }` (also deletes its photos) |
| POST | `/admin/inventory/:id/photos` | `{ mime: "image/webp"\|"image/jpeg"\|"image/png", data: "<base64, no data: prefix>" }` (≤ 1.5 MB decoded; resize in the browser first, ~1600 px long edge) | `{ ok, photo: { key, url } }` — max 8 photos per item |
| PATCH | `/admin/inventory/:id/photos` | `{ order: [key, key, ...] }` | `{ ok, item }` — first key becomes the cover |
| DELETE | `/admin/inventory/:id/photos/:key` | — | `{ ok }` |
| PATCH | `/admin/holds/:reference` | `{ status: "done" }` | `{ ok }` |

Errors use 400 (bad input), 401 (token), 404, 409, 413, 429, 500.

Deployed automatically by Cloudflare Workers Builds from `main` (folder `worker/`).
