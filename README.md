# FastFixIt Electronics website

The website for FastFixIt Electronics, LLC: board-level console, controller and computer repair in Kinston, NC.

- **Live site:** https://fastfixitelectronics.com
- **Hosting:** GitHub Pages (built automatically by GitHub Actions)
- **Repair form backend:** Cloudflare Worker in `worker/` (stores requests in D1, emails with Resend, spam check with Turnstile)

---

## The 3 files you'll actually edit

| To change… | Edit this file |
| --- | --- |
| Phone, email, hours, prices, turnaround times, towns served | `src/_data/site.json` |
| The estimator's devices, symptoms, times and starting prices | `src/assets/js/data.js` |
| The words on a page | `src/<page>.njk` (for example `src/services.njk`) |

Change a value in `site.json` and it updates **everywhere**: every page, the header, the footer, the hidden info Google reads, and the form. You never need to hunt through pages for your phone number again.

Then commit and push. GitHub rebuilds and publishes the site in about a minute.

## How the site is put together

```text
src/
  _data/site.json        ← your business info (the one settings file)
  _includes/base.njk     ← the shared header, footer and page setup
  index.njk              ← homepage
  services.njk  mail-in.njk  about.njk  request.njk  privacy.njk  404.njk
  ps5-hdmi-repair-kinston.njk  switch-drift-repair-kinston.njk
  greenville-console-repair.njk  goldsboro-console-repair.njk
  admin.njk  review.njk  ← private pages (not shown to Google)
  assets/css/main.css    ← the whole look of the site
  assets/js/             ← estimator, request form, admin inbox, review cards
  assets/img/            ← photos (.webp)
worker/                  ← the repair form backend (Cloudflare)
```

A tool called **Eleventy** takes the pages in `src/`, wraps each one in the shared header and footer, and writes the finished website to `_site/`. GitHub does this for you on every push, so you don't need to run it yourself.

## One-time setup on GitHub

1. Go to the repo on GitHub → **Settings** → **Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push to `main`. Watch it run under the **Actions** tab. Your custom domain and HTTPS settings stay as they are.

## Preview on your own computer (optional)

Needs Node.js 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. The page reloads as you save files.

## Photos

Put a new photo in `src/assets/img/` as `.webp`. On a page, add it with:

```njk
{% pic "photo-name", "Describe what the photo shows", "(max-width: 860px) 100vw, 50vw" %}
```

If you also save smaller versions named `photo-name-sm.webp` (about 1000px wide) and `photo-name-th.webp` (about 600px wide), phones will download those instead of the full-size photo automatically.

Photo credits for the Greenville and Goldsboro pages are in `src/assets/img/CREDITS.md`. Keep that file.

## The repair form backend (`worker/`)

Unchanged in how it works: requests are saved to D1, emailed through Resend, checked by Turnstile, and can create a RepairTracker ticket. See comments in `worker/wrangler.toml`.

**New in this version:** the For sale listings (above) and a submission limit (5 per connection and 3 per email address per hour) so the form can't be used to flood your inbox or send junk emails. To turn it on:

```bash
cd worker
npx wrangler d1 execute fastfixit-requests --remote --file=migrations/004-rate-limit.sql
npx wrangler deploy
```

If the new table is missing, the form keeps working without the limit.

**Automatic backend updates:** the backend is connected to this repo through Cloudflare Workers Builds (Cloudflare dashboard → Workers & Pages → fastfixit-repairs → Settings → Build). When something in `worker/` changes on `main`, Cloudflare redeploys it. Database changes (new files in `worker/migrations/`) still need to be run once by hand with the `wrangler d1 execute` command above.

Secrets (`ADMIN_TOKEN`, `RESEND_API_KEY`, `TURNSTILE_SECRET`, `TRACKER_INTAKE_TOKEN`) are set with `npx wrangler secret put NAME` and are never stored in this repo.

## Consoles for sale

The **For sale** page (`for-sale.html`) and the **PS5 for sale in Kinston** page (`ps5-for-sale-kinston.html`, same listings with PS5s on top) load your listings live from the backend. Nothing to rebuild when inventory changes.

To manage listings, open `admin.html` on your phone, paste your `ADMIN_TOKEN`, and switch to the **For sale** tab:

- **Add a console:** title, price, condition, warranty days, what's included, description, and photos straight from your camera (they're shrunk automatically before upload).
- **One tap status:** Available, On hold, Sold (stays on the site for 14 days marked "Sold"), Hidden.
- **Hold requests:** when a buyer taps "Ask me to hold it" you get an email, and it shows at the top of the tab with Call/Text/Email buttons. Marking the listing "On hold" is up to you.

Turn it on once (creates the tables for listings, photos and hold requests):

```bash
cd worker
npx wrangler d1 execute fastfixit-requests --remote --file=migrations/005-inventory.sql
npx wrangler deploy
```

Put your eBay store link in `ebayStoreUrl` in `site.json` to show "More on my eBay store". API details: `worker/INVENTORY_API.md`.

## Guides

The **Guides** section (`/guides/`) is your blog: repair tips, warning signs, repair stories. Each guide is built into a real page so Google can find it.

- **To post:** open `admin.html`, write the guide (Markdown: `## Heading`, `- list`, `**bold**`, photos), then press **Publish**.
- **When it shows up:** GitHub rebuilds the site every 30 minutes, so a published guide is live within about 30 minutes. Editing or unpublishing works the same way.
- **To publish right now:** on GitHub, open the repo → **Actions** → **Deploy site** → **Run workflow**. It's live in about a minute.

If the backend is down when GitHub rebuilds, that rebuild stops and the site that's already live stays as it is. Nothing disappears.

The pages are `src/guides/index.njk` (the list) and `src/guides/post.njk` (one guide). API details: `worker/GUIDES_API.md`.

## Private pages

- `admin.html`: your repair request inbox and For sale manager. Paste your `ADMIN_TOKEN` to open it.
- `review.html`: printable 3.5 × 2 in review cards with a QR code. Set `reviewUrl` in `site.json` to your Google "Ask for reviews" link (`g.page/r/...`) when you have it.

## After launching

- Submit `https://fastfixitelectronics.com/sitemap.xml` in Google Search Console.
- Ask every customer for a Google review (the review cards help).
