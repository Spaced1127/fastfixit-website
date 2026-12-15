# Prices and official quotes API

Same Worker as the repair form, For sale and Guides (`https://api.fastfixitelectronics.com`,
`window.FFI_CONFIG.apiBase` on the site). JSON bodies; responses `{ "ok": true, ... }` or
`{ "ok": false, "error": "readable message" }`.

## Prices (owner-editable price list)

The site's estimators start from the prices in `src/assets/js/data.js`. Prices saved in admin
override those, live, without a rebuild. Stored in D1 `settings` under key `prices` (JSON).

Price map shape (keys are stable ids from data.js):

```json
{
  "faults": { "console:no-video": { "from": 100, "partsExtra": false }, "console:no-power": { "from": 79, "partsExtra": true } },
  "addons": { "thermal": { "from": 60, "partsExtra": false } },
  "updatedAt": "2026-12-15T04:00:00.000Z"
}
```

`from: null` means "Quoted after diagnosis". A key that is absent means "use data.js".

| Method | Path | Auth | Body | Returns |
| --- | --- | --- | --- | --- |
| GET | `/prices` | public | — | `{ ok, prices }` (empty maps if never saved). Cache 60 s. |
| PUT | `/admin/prices` | admin | full price map (`faults`, `addons`) | `{ ok, prices }` — validates: numbers 0–100000 (whole dollars) or null; keys match `^[a-z0-9-]+:[a-z0-9-]+$` for faults and `^[a-z0-9-]+$` for addons; max 500 keys |

## Official quotes

The owner builds a written quote in admin and texts/emails the customer a private link:
`https://fastfixitelectronics.com/quote.html#<token>`. The customer opens it, sees the itemized
quote and taps **Approve** or **Decline** (optional note). The shop is emailed the answer.

Quote shape:

```json
{
  "id": "q8x2k4",                 // short id (admin)
  "number": "Q-1042",             // human number, increments from Q-1001
  "token": "<32 random chars>",   // secret for the customer link (admin responses only)
  "customerName": "Jordan",       // max 120
  "customerPhone": "252-555-0100",// max 60, optional
  "customerEmail": "",            // max 200, optional
  "device": "PS5 Disc (CFI-1215A)",// max 120
  "serial": "",                   // max 80, optional
  "findings": "HDMI port pins bent…",  // max 2000, plain text
  "items": [ { "label": "HDMI port replacement", "kind": "labor|part|other", "qty": 1, "price": 100 } ],  // max 30 items, price whole dollars (can be 0)
  "taxRate": 0,                   // percent, 0–15, applied to the item subtotal
  "shipping": 0,                  // whole dollars, optional (mail-in return)
  "subtotal": 100, "tax": 0, "total": 100,   // computed by the server, never trusted from the client
  "turnaround": "2–5 business days",  // max 80
  "validDays": 14,                // 1–90
  "warrantyDays": 90,             // 0–365
  "notes": "",                    // max 1000, shown to the customer
  "status": "draft",              // draft | sent | approved | declined | expired
  "customerNote": "",             // note left by the customer when answering (max 500)
  "createdAt": "…", "updatedAt": "…", "sentAt": null, "respondedAt": null, "expiresAt": null
}
```

`expiresAt` is set when status becomes `sent` (sentAt + validDays). A sent quote past `expiresAt`
reads as `expired` and can't be answered (the page says to text the shop for a fresh one).

| Method | Path | Auth | Body | Returns |
| --- | --- | --- | --- | --- |
| GET | `/quotes/:token` | public (token) | — | `{ ok, quote }` without `token`/`id`/internal fields. 404 for unknown or draft quotes. `Cache-Control: no-store` |
| POST | `/quotes/:token/respond` | public (token) | `{ decision: "approve"\|"decline", note? }` | `{ ok, quote }`. 409 if already answered or expired. Rate-limited like the repair form. Emails the shop (Resend), subject "Quote Q-1042 approved/declined – <name>". |
| GET | `/admin/quotes` | admin | — | `{ ok, quotes }` newest first (with `token`, plus `link`: full customer URL) |
| POST | `/admin/quotes` | admin | quote fields (no computed ones) | `{ ok, quote }` (status draft) |
| PATCH | `/admin/quotes/:id` | admin | any editable field, or `{ status: "sent" }` to mark it sent | `{ ok, quote }` — editing an approved/declined quote is refused (409); duplicate instead |
| POST | `/admin/quotes/:id/duplicate` | admin | — | `{ ok, quote }` new draft copy |
| DELETE | `/admin/quotes/:id` | admin | — | `{ ok }` |

The site's base URL for links comes from env `SITE_ORIGIN` (already set for CORS); fall back to
`https://fastfixitelectronics.com`.
