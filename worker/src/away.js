/**
 * "Away" notice: the owner turns it on from the admin page when the shop is
 * closed or he's out of town. The site shows a banner on every page and a
 * note on the repair form, and the customer auto-reply email mentions it.
 *
 * Stored in D1 `settings` under key "away". Dates are shop-local days
 * (America/New_York), inclusive. Empty dates mean "from now" / "until I turn
 * it off".
 *
 *   GET /status       public  { ok, away: { active, title, message, from, until } }
 *   GET /admin/away   admin   { ok, away: <saved settings> , active }
 *   PUT /admin/away   admin   { enabled, title, message, from, until }
 */

const AWAY_KEY = "away";
const SHOP_TZ = "America/New_York";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function handleAway(request, env, cors, url, h) {
  const path = url.pathname;
  const method = request.method;
  if (!env.DB) return h.json({ ok: false, error: "Storage is not configured." }, 500, cors);

  if (path === "/status" && method === "GET") {
    const away = await readAway(env);
    const res = h.json({ ok: true, away: publicAway(away) }, 200, cors);
    res.headers.set("Cache-Control", "public, max-age=60");
    return res;
  }

  if (path === "/admin/away") {
    const auth = h.requireAdmin(request, env);
    if (!auth.ok) return h.json({ ok: false, error: auth.error }, auth.status, cors);

    if (method === "GET") {
      const away = await readAway(env);
      return h.json({ ok: true, away, active: isActive(away) }, 200, cors);
    }

    if (method === "PUT") {
      let body;
      try { body = JSON.parse(await request.text()); } catch (e) { body = null; }
      if (!body || typeof body !== "object") return h.json({ ok: false, error: "The request could not be read." }, 400, cors);

      const from = String(body.from || "").trim();
      const until = String(body.until || "").trim();
      if (from && !DATE_RE.test(from)) return h.json({ ok: false, error: "The start date doesn't look right." }, 400, cors);
      if (until && !DATE_RE.test(until)) return h.json({ ok: false, error: "The end date doesn't look right." }, 400, cors);
      if (from && until && until < from) return h.json({ ok: false, error: "The end date is before the start date." }, 400, cors);

      const away = {
        enabled: Boolean(body.enabled),
        title: h.clip(h.clean(body.title), 80) || "I'm away",
        message: String(body.message || "").replace(/\r\n/g, "\n").trim().slice(0, 600),
        from,
        until,
        updatedAt: new Date().toISOString()
      };
      if (away.enabled && !away.message) {
        return h.json({ ok: false, error: "Add a short message so customers know what to expect." }, 400, cors);
      }

      await env.DB.prepare(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
      ).bind(AWAY_KEY, JSON.stringify(away), away.updatedAt).run();

      return h.json({ ok: true, away, active: isActive(away) }, 200, cors);
    }

    return h.json({ ok: false, error: "Method not allowed." }, 405, cors);
  }

  return h.json({ ok: false, error: "Not found." }, 404, cors);
}

/** The active notice, or null. Used by the customer auto-reply email. */
export async function getActiveAway(env) {
  if (!env.DB) return null;
  const away = await readAway(env);
  return isActive(away) ? away : null;
}

/** "Mon, Dec 29" style date for emails and the site. */
export function prettyDay(day) {
  if (!DATE_RE.test(day || "")) return "";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "UTC"
  });
}

async function readAway(env) {
  const empty = { enabled: false, title: "I'm away", message: "", from: "", until: "", updatedAt: null };
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(AWAY_KEY).first();
    if (!row) return empty;
    return { ...empty, ...JSON.parse(row.value || "{}") };
  } catch (e) {
    return empty;
  }
}

function shopToday() {
  // en-CA formats as YYYY-MM-DD
  return new Date().toLocaleDateString("en-CA", { timeZone: SHOP_TZ });
}

function isActive(away) {
  if (!away || !away.enabled) return false;
  const today = shopToday();
  if (away.from && today < away.from) return false;
  if (away.until && today > away.until) return false;
  return true;
}

function publicAway(away) {
  const active = isActive(away);
  if (!active) return { active: false };
  return { active: true, title: away.title, message: away.message, from: away.from, until: away.until };
}
