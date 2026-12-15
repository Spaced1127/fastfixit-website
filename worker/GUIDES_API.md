# Guides (blog) API

Served by the same Worker as the repair form and For sale listings, at
`https://api.fastfixitelectronics.com` (`window.FFI_CONFIG.apiBase` on the site).
Bodies are JSON. Responses are `{ "ok": true, ... }` or `{ "ok": false, "error": "readable message" }`.

The public site is built by Eleventy, which reads `GET /posts?full=1` at build time and
writes real HTML pages (good for Google). GitHub rebuilds the site every 30 minutes and on
every push, so a post published in admin appears on the site within about 30 minutes.

## Post shape

```json
{
  "id": "p7k2m9",                       // short random id
  "slug": "ps5-hdmi-port-signs",        // URL: /guides/ps5-hdmi-port-signs.html — a-z, 0-9, hyphens, max 80
  "title": "5 signs your PS5 HDMI port is failing",   // max 140
  "summary": "Flickering, no signal, a loose cable…",  // max 300, used as the meta description and card text
  "category": "Guide",                  // free text, max 40 (e.g. Guide, Repair story, News)
  "body": "## Markdown\n\nText…",        // Markdown, max 40000 chars. Raw HTML is NOT rendered.
  "cover": "https://api.fastfixitelectronics.com/posts/image/im_ab12cd34ef56",  // or "" — first image shown on cards
  "status": "draft",                    // draft | published
  "createdAt": "2026-12-15T04:00:00.000Z",
  "updatedAt": "2026-12-15T04:00:00.000Z",
  "publishedAt": null                   // set the first time status becomes "published"; kept if later unpublished and republished
}
```

Slug rules: when creating, the slug comes from `slug` if given, otherwise from the title.
It is lower-cased, non `a-z0-9` runs become `-`, trimmed, max 80. If another post has it,
`-2`, `-3`… is appended. Changing the slug of a published post is allowed (owner's choice),
but admin should warn that the old link will stop working.

## Public

| Method | Path | Returns |
| --- | --- | --- |
| GET | `/posts` | `{ ok, posts }` — published only, newest `publishedAt` first, without `body`. Cache 60 s. |
| GET | `/posts?full=1` | Same, with `body`. Used by the site build. |
| GET | `/posts/:slug` | `{ ok, post }` — published only (404 otherwise), with `body`. |
| GET | `/posts/image/:key` | Image bytes, `Cache-Control: public, max-age=31536000, immutable`. |

## Admin (header `Authorization: Bearer <ADMIN_TOKEN>`)

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| GET | `/admin/posts` | — | `{ ok, posts }` — all posts incl. drafts, with `body`, newest `updatedAt` first |
| POST | `/admin/posts` | `{ title, slug?, summary?, category?, body?, cover?, status? }` | `{ ok, post }` |
| PATCH | `/admin/posts/:id` | any of those fields | `{ ok, post }` |
| DELETE | `/admin/posts/:id` | — | `{ ok }` (also deletes the post's images) |
| POST | `/admin/posts/:id/images` | `{ mime: "image/webp"\|"image/jpeg"\|"image/png", data: "<base64>" }` (≤ 1.5 MB decoded; resize in the browser to ~1600 px first) | `{ ok, image: { key, url } }` — max 30 images per post |
| DELETE | `/admin/posts/:id/images/:key` | — | `{ ok }` |

Errors: 400 bad input, 401 token, 404, 409 (slug taken when explicitly set), 413, 500.
