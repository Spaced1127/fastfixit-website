/**
 * Owner-editable price list and official written quotes.
 * Contract: ../QUOTES_API.md. Storage: D1 `settings` (key "prices") and
 * `quotes` (migrations/007-quotes.sql). Totals are always computed here,
 * never trusted from the browser.
 */

const PRICE_KEY = "prices";
const MAX_PRICE_KEYS = 500;
const FAULT_KEY = /^[a-z0-9-]+:[a-z0-9-]+$/;
const ADDON_KEY = /^[a-z0-9-]+$/;
const KINDS = new Set(["labor", "part", "other"]);
const MAX_ITEMS = 30;
const FIRST_NUMBER = 1001;
const DEFAULT_SITE = "https://fastfixitelectronics.com";

export async function handleQuotes(request, env, cors, url, h) {
  const path = url.pathname;
  const method = request.method;

  if (!env.DB) return h.json({ ok: false, error: "Quote storage is not configured." }, 500, cors);

  // ---------- public ----------
  if (path === "/prices" && method === "GET") {
    const res = h.json({ ok: true, prices: await readPrices(env) }, 200, cors);
    res.headers.set("Cache-Control", "public, max-age=60");
    return res;
  }

  if (path.startsWith("/quotes/")) {
    const parts = path.slice("/quotes/".length).split("/").map(decodeURIComponent);
    const token = parts[0];
    if (parts.length === 1 && method === "GET") return publicGet(env, cors, h, token);
    if (parts.length === 2 && parts[1] === "respond" && method === "POST") return respond(request, env, cors, h, token);
    return h.json({ ok: false, error: "Not found." }, 404, cors);
  }

  // ---------- admin ----------
  if (path === "/admin/prices" || path === "/admin/quotes" || path.startsWith("/admin/quotes/")) {
    const auth = h.requireAdmin(request, env);
    if (!auth.ok) return h.json({ ok: false, error: auth.error }, auth.status, cors);

    if (path === "/admin/prices") {
      if (method === "GET") return h.json({ ok: true, prices: await readPrices(env) }, 200, cors);
      if (method === "PUT") return savePrices(request, env, cors, h);
      return h.json({ ok: false, error: "Method not allowed." }, 405, cors);
    }

    if (path === "/admin/quotes") {
      if (method === "GET") return listAdmin(env, cors, h);
      if (method === "POST") return createQuote(request, env, cors, h);
      return h.json({ ok: false, error: "Method not allowed." }, 405, cors);
    }

    const parts = path.slice("/admin/quotes/".length).split("/").map(decodeURIComponent);
    const id = parts[0];
    if (parts.length === 1 && method === "PATCH") return updateQuote(request, env, cors, h, id);
    if (parts.length === 1 && method === "DELETE") {
      const res = await env.DB.prepare("DELETE FROM quotes WHERE id = ?").bind(id).run();
      if (!res.meta || !res.meta.changes) return h.json({ ok: false, error: "Quote not found." }, 404, cors);
      return h.json({ ok: true }, 200, cors);
    }
    if (parts.length === 2 && parts[1] === "duplicate" && method === "POST") return duplicateQuote(env, cors, h, id);
  }

  return h.json({ ok: false, error: "Not found." }, 404, cors);
}

/* ---------------- prices ---------------- */

async function readPrices(env) {
  const empty = { faults: {}, addons: {}, updatedAt: null };
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(PRICE_KEY).first();
    if (!row) return empty;
    const v = JSON.parse(row.value || "{}");
    return {
      faults: v && typeof v.faults === "object" && v.faults ? v.faults : {},
      addons: v && typeof v.addons === "object" && v.addons ? v.addons : {},
      updatedAt: (v && v.updatedAt) || null
    };
  } catch (e) {
    return empty;
  }
}

function readPriceMap(input, pattern, label) {
  if (input === undefined || input === null) return { values: {} };
  if (typeof input !== "object" || Array.isArray(input)) return { error: `${label} must be an object.` };
  const out = {};
  for (const [key, entry] of Object.entries(input)) {
    if (!pattern.test(key)) return { error: `"${String(key).slice(0, 60)}" isn't a valid ${label.toLowerCase()} id.` };
    if (!entry || typeof entry !== "object") return { error: `The price for "${key}" could not be read.` };
    let from = entry.from;
    if (from === "" || from === undefined) from = null;
    if (from !== null) {
      const n = Number(from);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0 || n > 100000) {
        return { error: `The price for "${key}" must be a whole dollar amount from 0 to 100000, or empty.` };
      }
      from = n;
    }
    out[key] = { from, partsExtra: entry.partsExtra === true };
  }
  return { values: out };
}

async function savePrices(request, env, cors, h) {
  const body = await readJson(request);
  if (!body) return h.json({ ok: false, error: "The request could not be read." }, 400, cors);
  const faults = readPriceMap(body.faults, FAULT_KEY, "Faults");
  if (faults.error) return h.json({ ok: false, error: faults.error }, 400, cors);
  const addons = readPriceMap(body.addons, ADDON_KEY, "Add-ons");
  if (addons.error) return h.json({ ok: false, error: addons.error }, 400, cors);
  if (Object.keys(faults.values).length + Object.keys(addons.values).length > MAX_PRICE_KEYS) {
    return h.json({ ok: false, error: `That's more than ${MAX_PRICE_KEYS} prices.` }, 400, cors);
  }
  const prices = { faults: faults.values, addons: addons.values, updatedAt: now() };
  await env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(PRICE_KEY, JSON.stringify(prices), prices.updatedAt).run();
  return h.json({ ok: true, prices }, 200, cors);
}

/* ---------------- quotes: public ---------------- */

async function publicGet(env, cors, h, token) {
  const row = await getByToken(env, token);
  if (!row || row.status === "draft") return noStore(h.json({ ok: false, error: "Quote not found." }, 404, cors));
  return noStore(h.json({ ok: true, quote: toQuote(row, env, false) }, 200, cors));
}

async function respond(request, env, cors, h, token) {
  if (!h.originAllowed(request, env)) return h.json({ ok: false, error: "Origin not allowed." }, 403, cors);
  const body = await readJson(request);
  if (!body) return h.json({ ok: false, error: "The request could not be read." }, 400, cors);
  const decision = body.decision === "approve" ? "approved" : body.decision === "decline" ? "declined" : "";
  if (!decision) return h.json({ ok: false, error: "Choose Approve or Decline." }, 400, cors);
  const note = String(body.note || "").replace(/\r\n/g, "\n").trim().slice(0, 500);

  const row = await getByToken(env, token);
  if (!row || row.status === "draft") return noStore(h.json({ ok: false, error: "Quote not found." }, 404, cors));
  const current = effectiveStatus(row);
  if (current === "approved" || current === "declined") {
    return noStore(h.json({ ok: false, error: "This quote was already answered.", quote: toQuote(row, env, false) }, 409, cors));
  }
  if (current === "expired") {
    return noStore(h.json({ ok: false, error: "This quote has expired. Text me for a fresh one.", quote: toQuote(row, env, false) }, 409, cors));
  }

  if (await h.rateLimited(env, request.headers.get("CF-Connecting-IP") || "", "")) {
    return h.json({ ok: false, error: "Too many requests from this connection. Please wait an hour, or text the shop." }, 429, cors);
  }

  const t = now();
  const res = await env.DB.prepare(
    "UPDATE quotes SET status = ?, customer_note = ?, responded_at = ?, updated_at = ? WHERE id = ? AND status = 'sent' AND (expires_at IS NULL OR expires_at > ?)"
  ).bind(decision, note, t, t, row.id, t).run();
  if (!res.meta || !res.meta.changes) {
    const fresh = await getById(env, row.id);
    return noStore(h.json({ ok: false, error: "This quote can't be answered anymore.", quote: fresh ? toQuote(fresh, env, false) : null }, 409, cors));
  }
  const updated = await getById(env, row.id);
  const quote = toQuote(updated, env, false);

  if (env.RESEND_API_KEY && env.TO_EMAIL && env.FROM_EMAIL) {
    try {
      const to = String(env.TO_EMAIL).split(",").map((s) => s.trim()).filter(Boolean);
      const word = decision === "approved" ? "approved" : "declined";
      const lines = [
        ["Quote", quote.number],
        ["Answer", word === "approved" ? "Approved" : "Declined"],
        ["Customer", updated.customer_name || "—"],
        ["Phone", updated.customer_phone || "—"],
        ["Email", updated.customer_email || "—"],
        ["Device", quote.device || "—"],
        ["Total", "$" + money(quote.total)],
        ["Their note", note || "—"]
      ];
      await h.resend(env, {
        from: env.FROM_EMAIL,
        to,
        ...(updated.customer_email ? { reply_to: updated.customer_email } : {}),
        subject: `Quote ${quote.number} ${word} – ${h.headerSafe(updated.customer_name || "customer")}`,
        text: lines.map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\nOpen the admin page, Quotes tab, to reply.",
        html:
          `<p style="font:15px Arial,sans-serif">A customer ${word} a quote.</p><table style="font:15px Arial,sans-serif;border-collapse:collapse">` +
          lines.map(([k, v]) => `<tr><td style="padding:6px 12px;color:#666">${h.escapeHtml(k)}</td><td style="padding:6px 12px">${h.escapeHtml(v)}</td></tr>`).join("") +
          `</table><p style="font:14px Arial,sans-serif;color:#666">Open the admin page, Quotes tab, to reply.</p>`
      });
    } catch (e) {
      console.error("quote email failed", e && e.message);
    }
  }

  return noStore(h.json({ ok: true, quote }, 200, cors));
}

/* ---------------- quotes: admin ---------------- */

async function listAdmin(env, cors, h) {
  const { results } = await env.DB.prepare("SELECT * FROM quotes ORDER BY number DESC LIMIT 500").all();
  return noStore(h.json({ ok: true, quotes: (results || []).map((r) => toQuote(r, env, true)) }, 200, cors));
}

async function createQuote(request, env, cors, h) {
  const body = await readJson(request);
  const fields = readFields(body, h);
  if (fields.error) return h.json({ ok: false, error: fields.error }, 400, cors);
  const v = fields.values;
  if (!v.customerName) return h.json({ ok: false, error: "Add the customer's name." }, 400, cors);
  const row = await insertQuote(env, v);
  return h.json({ ok: true, quote: toQuote(row, env, true) }, 200, cors);
}

async function updateQuote(request, env, cors, h, id) {
  const existing = await getById(env, id);
  if (!existing) return h.json({ ok: false, error: "Quote not found." }, 404, cors);
  if (existing.status === "approved" || existing.status === "declined") {
    return h.json({ ok: false, error: "This quote was already answered. Duplicate it to make changes." }, 409, cors);
  }
  const body = await readJson(request);
  const fields = readFields(body, h);
  if (fields.error) return h.json({ ok: false, error: fields.error }, 400, cors);
  const v = fields.values;
  if (v.customerName !== undefined && !v.customerName) return h.json({ ok: false, error: "The customer's name can't be empty." }, 400, cors);

  let markSent = false;
  if (body.status !== undefined) {
    if (body.status !== "sent") return h.json({ ok: false, error: "Only \"sent\" can be set here." }, 400, cors);
    markSent = true;
  }

  const cols = {
    customerName: "customer_name", customerPhone: "customer_phone", customerEmail: "customer_email", device: "device",
    serial: "serial", findings: "findings", taxRate: "tax_rate", shipping: "shipping", turnaround: "turnaround",
    validDays: "valid_days", warrantyDays: "warranty_days", notes: "notes"
  };
  const sets = [];
  const args = [];
  for (const [k, col] of Object.entries(cols)) {
    if (v[k] !== undefined) { sets.push(`${col} = ?`); args.push(v[k]); }
  }
  if (v.items !== undefined) { sets.push("items = ?"); args.push(JSON.stringify(v.items)); }

  const t = now();
  const validDays = v.validDays !== undefined ? v.validDays : existing.valid_days;
  const items = v.items !== undefined ? v.items : parseItems(existing.items);
  if (markSent) {
    if (!items.length) return h.json({ ok: false, error: "Add at least one line item before sending." }, 400, cors);
    sets.push("status = 'sent'", "sent_at = ?", "expires_at = ?");
    args.push(t, addDays(t, validDays));
  } else if (v.validDays !== undefined && existing.sent_at) {
    sets.push("expires_at = ?");
    args.push(addDays(existing.sent_at, validDays));
  }
  sets.push("updated_at = ?");
  args.push(t, id);
  await env.DB.prepare(`UPDATE quotes SET ${sets.join(", ")} WHERE id = ? AND status NOT IN ('approved', 'declined')`).bind(...args).run();
  return h.json({ ok: true, quote: toQuote(await getById(env, id), env, true) }, 200, cors);
}

async function duplicateQuote(env, cors, h, id) {
  const r = await getById(env, id);
  if (!r) return h.json({ ok: false, error: "Quote not found." }, 404, cors);
  const row = await insertQuote(env, {
    customerName: r.customer_name, customerPhone: r.customer_phone, customerEmail: r.customer_email, device: r.device,
    serial: r.serial, findings: r.findings, items: parseItems(r.items), taxRate: r.tax_rate, shipping: r.shipping,
    turnaround: r.turnaround, validDays: r.valid_days, warrantyDays: r.warranty_days, notes: r.notes
  });
  return h.json({ ok: true, quote: toQuote(row, env, true) }, 200, cors);
}

async function insertQuote(env, v) {
  const t = now();
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = randomId(6);
    const token = randomId(32);
    const max = await env.DB.prepare("SELECT MAX(number) AS n FROM quotes").first();
    const number = Math.max(FIRST_NUMBER, ((max && max.n) || 0) + 1);
    try {
      await env.DB.prepare(
        `INSERT INTO quotes (id, number, token, customer_name, customer_phone, customer_email, device, serial, findings, items,
           tax_rate, shipping, turnaround, valid_days, warranty_days, notes, status, customer_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', '', ?, ?)`
      ).bind(id, number, token, v.customerName || "", v.customerPhone || "", v.customerEmail || "", v.device || "", v.serial || "",
        v.findings || "", JSON.stringify(v.items || []), v.taxRate ?? 0, v.shipping ?? 0, v.turnaround || "",
        v.validDays ?? 14, v.warrantyDays ?? 90, v.notes || "", t, t).run();
      return getById(env, id);
    } catch (e) {
      if (!/UNIQUE/i.test(String(e && e.message))) throw e;
    }
  }
  throw new Error("Could not create a quote number.");
}

/* ---------------- helpers ---------------- */

function readFields(body, h) {
  if (!body || typeof body !== "object") return { error: "The request could not be read." };
  const v = {};
  const str = (k, max) => { if (body[k] !== undefined) v[k] = h.clip(h.clean(body[k]), max); };
  const text = (k, max) => { if (body[k] !== undefined) v[k] = String(body[k] ?? "").replace(/\r\n/g, "\n").trim().slice(0, max); };
  str("customerName", 120); str("customerPhone", 60); str("customerEmail", 200); str("device", 120);
  str("serial", 80); str("turnaround", 80);
  text("findings", 2000); text("notes", 1000);
  if (v.customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.customerEmail)) return { error: "That email doesn't look right." };

  const int = (k, min, max, label) => {
    if (body[k] === undefined) return null;
    const raw = body[k] === "" || body[k] === null ? 0 : Number(body[k]);
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < min || raw > max) return `${label} must be a whole number from ${min} to ${max}.`;
    v[k] = raw;
    return null;
  };
  const err = int("shipping", 0, 100000, "Return shipping") || int("validDays", 1, 90, "Valid days") ||
    int("warrantyDays", 0, 365, "Warranty days");
  if (err) return { error: err };
  if (body.taxRate !== undefined) {
    const r = body.taxRate === "" || body.taxRate === null ? 0 : Number(body.taxRate);
    if (!Number.isFinite(r) || r < 0 || r > 15) return { error: "Tax must be from 0 to 15 percent." };
    v.taxRate = Math.round(r * 1000) / 1000;
  }

  if (body.items !== undefined) {
    if (!Array.isArray(body.items)) return { error: "Line items could not be read." };
    if (body.items.length > MAX_ITEMS) return { error: `A quote can have up to ${MAX_ITEMS} line items.` };
    const items = [];
    for (let i = 0; i < body.items.length; i++) {
      const it = body.items[i] || {};
      const label = h.clip(h.clean(it.label), 200);
      if (!label) return { error: `Line ${i + 1} needs a description.` };
      const kind = KINDS.has(it.kind) ? it.kind : "other";
      const qty = it.qty === undefined || it.qty === "" ? 1 : Number(it.qty);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { error: `Line ${i + 1}: quantity must be a whole number from 1 to 99.` };
      const price = it.price === "" || it.price === undefined || it.price === null ? NaN : Number(it.price);
      if (!Number.isInteger(price) || price < 0 || price > 100000) return { error: `Line ${i + 1}: price must be a whole dollar amount.` };
      items.push({ label, kind, qty, price });
    }
    v.items = items;
  }
  return { values: v };
}

function computeTotals(items, taxRate, shipping) {
  const subtotal = items.reduce((sum, it) => sum + it.qty * it.price, 0);
  const taxCents = Math.round(subtotal * (Number(taxRate) || 0)); // dollars × percent = cents
  const tax = taxCents / 100;
  const total = Math.round((subtotal + (Number(shipping) || 0)) * 100 + taxCents) / 100;
  return { subtotal, tax, total };
}

function effectiveStatus(r) {
  if (r.status === "sent" && r.expires_at && r.expires_at <= now()) return "expired";
  return r.status;
}

function toQuote(r, env, admin) {
  const items = parseItems(r.items);
  const totals = computeTotals(items, r.tax_rate, r.shipping);
  const q = {
    number: "Q-" + r.number,
    customerName: r.customer_name || "",
    device: r.device || "",
    serial: r.serial || "",
    findings: r.findings || "",
    items,
    taxRate: Number(r.tax_rate) || 0,
    shipping: Number(r.shipping) || 0,
    subtotal: totals.subtotal,
    tax: totals.tax,
    total: totals.total,
    turnaround: r.turnaround || "",
    validDays: r.valid_days,
    warrantyDays: r.warranty_days,
    notes: r.notes || "",
    status: effectiveStatus(r),
    customerNote: r.customer_note || "",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    sentAt: r.sent_at || null,
    respondedAt: r.responded_at || null,
    expiresAt: r.expires_at || null
  };
  if (admin) {
    return {
      id: r.id,
      ...q,
      token: r.token,
      link: `${siteOrigin(env)}/quote.html#${r.token}`,
      customerPhone: r.customer_phone || "",
      customerEmail: r.customer_email || ""
    };
  }
  return q;
}

function siteOrigin(env) {
  const first = String(env.SITE_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean)[0];
  return (first || DEFAULT_SITE).replace(/\/+$/, "");
}

function parseItems(value) {
  try {
    const a = JSON.parse(value || "[]");
    return Array.isArray(a) ? a.filter((i) => i && typeof i === "object") : [];
  } catch (e) {
    return [];
  }
}

async function getByToken(env, token) {
  if (!/^[a-z0-9]{32}$/.test(String(token || ""))) return null;
  return env.DB.prepare("SELECT * FROM quotes WHERE token = ?").bind(token).first();
}

async function getById(env, id) {
  if (!id) return null;
  return env.DB.prepare("SELECT * FROM quotes WHERE id = ?").bind(id).first();
}

function noStore(res) {
  res.headers.set("Cache-Control", "no-store");
  return res;
}

function money(n) {
  return Number(n || 0).toFixed(2).replace(/\.00$/, "");
}

function addDays(iso, days) {
  return new Date(new Date(iso).getTime() + Number(days || 14) * 86400000).toISOString();
}

async function readJson(request, max = 64 * 1024) {
  try {
    const text = await request.text();
    if (text.length > max) return null;
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch (e) {
    return null;
  }
}

function randomId(len) {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => chars[b % chars.length]).join("");
}

function now() {
  return new Date().toISOString();
}
