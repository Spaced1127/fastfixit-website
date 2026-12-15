/**
 * For-sale inventory: public listing, photos, hold requests, and the
 * admin endpoints the owner uses from the private admin page.
 * Contract: ../INVENTORY_API.md. Storage: D1 (tables in migrations/005-inventory.sql).
 * Photos are stored in D1 as small, browser-resized images.
 */

const STATUSES = new Set(["available", "hold", "sold", "hidden"]);
const MAX_PHOTOS = 8;
const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;
const PHOTO_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
const SOLD_VISIBLE_DAYS = 14;

export async function handleInventory(request, env, cors, url, h) {
  const path = url.pathname;
  const method = request.method;

  if (!env.DB) return h.json({ ok: false, error: "Inventory storage is not configured." }, 500, cors);

  // ---------- public ----------
  if (path === "/inventory" && method === "GET") return listPublic(env, cors, url, h);

  if (path.startsWith("/inventory/photo/") && method === "GET") {
    return servePhoto(env, path.slice("/inventory/photo/".length));
  }

  if (path === "/inventory/hold" && method === "POST") return createHold(request, env, cors, url, h);

  // ---------- admin ----------
  if (path.startsWith("/admin/inventory") || path.startsWith("/admin/holds/")) {
    const auth = h.requireAdmin(request, env);
    if (!auth.ok) return h.json({ ok: false, error: auth.error }, auth.status, cors);

    if (path === "/admin/inventory" && method === "GET") return listAdmin(env, cors, url, h);
    if (path === "/admin/inventory" && method === "POST") return createItem(request, env, cors, url, h);

    if (path.startsWith("/admin/holds/") && method === "PATCH") {
      const ref = decodeURIComponent(path.slice("/admin/holds/".length));
      const body = await readJson(request);
      const status = body && body.status === "done" ? "done" : "new";
      const res = await env.DB.prepare("UPDATE inventory_holds SET status = ? WHERE reference = ?").bind(status, ref).run();
      if (!res.meta || !res.meta.changes) return h.json({ ok: false, error: "Hold request not found." }, 404, cors);
      return h.json({ ok: true }, 200, cors);
    }

    const parts = path.slice("/admin/inventory/".length).split("/").map(decodeURIComponent);
    const id = parts[0];
    if (!id) return h.json({ ok: false, error: "Not found." }, 404, cors);

    if (parts.length === 1) {
      if (method === "PATCH") return updateItem(request, env, cors, url, h, id);
      if (method === "DELETE") {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM inventory_photos WHERE item_id = ?").bind(id),
          env.DB.prepare("DELETE FROM inventory WHERE id = ?").bind(id)
        ]);
        return h.json({ ok: true }, 200, cors);
      }
    }

    if (parts[1] === "photos") {
      if (parts.length === 2 && method === "POST") return addPhoto(request, env, cors, url, h, id);
      if (parts.length === 2 && method === "PATCH") return reorderPhotos(request, env, cors, url, h, id);
      if (parts.length === 3 && method === "DELETE") {
        const item = await getItemRow(env, id);
        if (!item) return h.json({ ok: false, error: "Listing not found." }, 404, cors);
        const keys = parsePhotos(item.photos).filter((k) => k !== parts[2]);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM inventory_photos WHERE key = ? AND item_id = ?").bind(parts[2], id),
          env.DB.prepare("UPDATE inventory SET photos = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(keys), now(), id)
        ]);
        return h.json({ ok: true }, 200, cors);
      }
    }
  }

  return h.json({ ok: false, error: "Not found." }, 404, cors);
}

/* ---------------- public ---------------- */

async function listPublic(env, cors, url, h) {
  const soldSince = new Date(Date.now() - SOLD_VISIBLE_DAYS * 86400000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT * FROM inventory
     WHERE status IN ('available', 'hold') OR (status = 'sold' AND sold_at >= ?)
     ORDER BY CASE status WHEN 'sold' THEN 1 ELSE 0 END, sort ASC, created_at DESC`
  ).bind(soldSince).all();
  const res = h.json({ ok: true, items: (results || []).map((r) => toItem(r, url, false)) }, 200, cors);
  res.headers.set("Cache-Control", "public, max-age=60");
  return res;
}

async function servePhoto(env, key) {
  if (!/^ph_[a-z0-9]{8,24}$/.test(key)) return new Response("Not found", { status: 404 });
  const row = await env.DB.prepare("SELECT mime, data FROM inventory_photos WHERE key = ?").bind(key).first();
  if (!row) return new Response("Not found", { status: 404 });
  const bytes = row.data instanceof ArrayBuffer ? row.data : new Uint8Array(row.data);
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": row.mime,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

async function createHold(request, env, cors, url, h) {
  if (!h.originAllowed(request, env)) return h.json({ ok: false, error: "Origin not allowed." }, 403, cors);
  const body = await readJson(request);
  if (!body) return h.json({ ok: false, error: "The request could not be read." }, 400, cors);

  // Bots: hidden field filled, or submitted in under two seconds.
  const startedAt = Number(body.startedAt) || 0;
  if (h.clean(body.website).length > 0 || (startedAt > 0 && Date.now() - startedAt < 2000)) {
    return h.json({ ok: true, reference: makeRef("H-") }, 200, cors);
  }

  const name = h.clip(h.clean(body.name), 120);
  const phone = h.clip(h.clean(body.phone), 60);
  const email = h.clip(h.clean(body.email), 200);
  const contact = ["text", "call", "email"].includes(body.contact) ? body.contact : "text";
  const message = h.clip(h.clean(body.message), 1000);
  const itemId = h.clip(h.clean(body.itemId), 40);

  if (!name) return h.json({ ok: false, error: "Please add your name." }, 400, cors);
  if (!phone && !email) return h.json({ ok: false, error: "Please add a phone number or email so I can reach you." }, 400, cors);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return h.json({ ok: false, error: "That email doesn't look right." }, 400, cors);
  if (phone && phone.replace(/\D/g, "").length < 7) return h.json({ ok: false, error: "That phone number looks too short." }, 400, cors);

  if (await h.rateLimited(env, request.headers.get("CF-Connecting-IP") || "", email.toLowerCase())) {
    return h.json({ ok: false, error: "Too many requests from this connection. Please wait an hour, or text or email the shop." }, 429, cors);
  }

  if (env.TURNSTILE_SECRET) {
    const token = h.clean(body.turnstileToken);
    if (!token || !(await h.verifyTurnstile(token, env, request))) {
      return h.json({ ok: false, error: "Verification failed. Refresh the page and try again." }, 400, cors);
    }
  }

  const item = await getItemRow(env, itemId);
  if (!item || item.status === "hidden") return h.json({ ok: false, error: "That listing isn't available anymore." }, 404, cors);
  if (item.status !== "available") {
    return h.json({ ok: false, error: "Someone got there first. This one isn't available anymore." }, 409, cors);
  }

  const reference = makeRef("H-");
  const createdAt = now();
  await env.DB.prepare(
    `INSERT INTO inventory_holds (reference, item_id, item_title, name, phone, email, contact, message, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`
  ).bind(reference, item.id, item.title, name, phone, email, contact, message, createdAt).run();

  if (env.RESEND_API_KEY && env.TO_EMAIL && env.FROM_EMAIL) {
    const to = String(env.TO_EMAIL).split(",").map((s) => s.trim()).filter(Boolean);
    const lines = [
      ["Listing", `${item.title} ($${item.price})`],
      ["Name", name],
      ["Phone", phone || "—"],
      ["Email", email || "—"],
      ["Prefers", contact],
      ["Message", message || "—"],
      ["Reference", reference]
    ];
    await h.resend(env, {
      from: env.FROM_EMAIL,
      to,
      ...(email ? { reply_to: email } : {}),
      subject: `Hold request ${reference}: ${h.headerSafe(item.title)} - ${h.headerSafe(name)}`,
      text: lines.map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\nMark it \"On hold\" in the admin page if you're holding it.",
      html:
        `<p style="font:15px Arial,sans-serif">Someone wants you to hold a console.</p><table style="font:15px Arial,sans-serif;border-collapse:collapse">` +
        lines.map(([k, v]) => `<tr><td style="padding:6px 12px;color:#666">${h.escapeHtml(k)}</td><td style="padding:6px 12px">${h.escapeHtml(v)}</td></tr>`).join("") +
        `</table><p style="font:14px Arial,sans-serif;color:#666">Mark it "On hold" in the admin page if you're holding it.</p>`
    });
  }

  return h.json({ ok: true, reference }, 200, cors);
}

/* ---------------- admin ---------------- */

async function listAdmin(env, cors, url, h) {
  const items = await env.DB.prepare(
    "SELECT * FROM inventory ORDER BY CASE status WHEN 'sold' THEN 2 WHEN 'hidden' THEN 3 ELSE 0 END, sort ASC, created_at DESC"
  ).all();
  const holds = await env.DB.prepare("SELECT * FROM inventory_holds ORDER BY created_at DESC LIMIT 100").all();
  return h.json(
    {
      ok: true,
      items: (items.results || []).map((r) => toItem(r, url, true)),
      holds: (holds.results || []).map((r) => ({
        reference: r.reference,
        itemId: r.item_id,
        itemTitle: r.item_title,
        name: r.name,
        phone: r.phone || "",
        email: r.email || "",
        contact: r.contact,
        message: r.message || "",
        status: r.status,
        createdAt: r.created_at
      }))
    },
    200,
    cors
  );
}

async function createItem(request, env, cors, url, h) {
  const body = await readJson(request);
  const fields = readFields(body, h, true);
  if (fields.error) return h.json({ ok: false, error: fields.error }, 400, cors);
  const id = randomId(6);
  const t = now();
  const v = fields.values;
  await env.DB.prepare(
    `INSERT INTO inventory (id, title, platform, condition, price, warranty_days, description, includes, status, photos, sort, created_at, updated_at, sold_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`
  ).bind(id, v.title, v.platform ?? "", v.condition ?? "", v.price ?? 0, v.warrantyDays ?? 90, v.description ?? "",
    v.includes ?? "", v.status ?? "available", v.sort ?? 0, t, t, v.status === "sold" ? t : null).run();
  return h.json({ ok: true, item: toItem(await getItemRow(env, id), url, true) }, 200, cors);
}

async function updateItem(request, env, cors, url, h, id) {
  const existing = await getItemRow(env, id);
  if (!existing) return h.json({ ok: false, error: "Listing not found." }, 404, cors);
  const body = await readJson(request);
  const fields = readFields(body, h, false);
  if (fields.error) return h.json({ ok: false, error: fields.error }, 400, cors);
  const v = fields.values;
  const cols = { title: "title", platform: "platform", condition: "condition", price: "price", warrantyDays: "warranty_days",
    description: "description", includes: "includes", status: "status", sort: "sort" };
  const sets = [];
  const args = [];
  for (const [k, col] of Object.entries(cols)) {
    if (v[k] !== undefined) { sets.push(`${col} = ?`); args.push(v[k]); }
  }
  if (v.status !== undefined && v.status !== existing.status) {
    sets.push("sold_at = ?");
    args.push(v.status === "sold" ? now() : null);
  }
  sets.push("updated_at = ?");
  args.push(now(), id);
  await env.DB.prepare(`UPDATE inventory SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  return h.json({ ok: true, item: toItem(await getItemRow(env, id), url, true) }, 200, cors);
}

async function addPhoto(request, env, cors, url, h, id) {
  const item = await getItemRow(env, id);
  if (!item) return h.json({ ok: false, error: "Listing not found." }, 404, cors);
  const keys = parsePhotos(item.photos);
  if (keys.length >= MAX_PHOTOS) return h.json({ ok: false, error: `A listing can have up to ${MAX_PHOTOS} photos.` }, 400, cors);

  const body = await readJson(request, 3 * 1024 * 1024);
  if (!body) return h.json({ ok: false, error: "The photo could not be read. Try a smaller photo." }, 413, cors);
  const mime = String(body.mime || "");
  if (!PHOTO_TYPES.has(mime)) return h.json({ ok: false, error: "Photos must be JPEG, PNG or WebP." }, 400, cors);

  let bytes;
  try {
    const bin = atob(String(body.data || ""));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (e) {
    return h.json({ ok: false, error: "The photo could not be read." }, 400, cors);
  }
  if (!bytes.length) return h.json({ ok: false, error: "The photo is empty." }, 400, cors);
  if (bytes.length > MAX_PHOTO_BYTES) return h.json({ ok: false, error: "That photo is too large. It should be under 1.5 MB after resizing." }, 413, cors);
  if (!sniffMatches(bytes, mime)) return h.json({ ok: false, error: "That file isn't a valid image." }, 400, cors);

  const key = "ph_" + randomId(12);
  keys.push(key);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO inventory_photos (key, item_id, mime, data, created_at) VALUES (?, ?, ?, ?, ?)").bind(key, id, mime, bytes, now()),
    env.DB.prepare("UPDATE inventory SET photos = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(keys), now(), id)
  ]);
  return h.json({ ok: true, photo: { key, url: photoUrl(url, key) } }, 200, cors);
}

async function reorderPhotos(request, env, cors, url, h, id) {
  const item = await getItemRow(env, id);
  if (!item) return h.json({ ok: false, error: "Listing not found." }, 404, cors);
  const body = await readJson(request);
  const current = parsePhotos(item.photos);
  const order = Array.isArray(body && body.order) ? body.order.filter((k) => current.includes(k)) : [];
  const rest = current.filter((k) => !order.includes(k));
  await env.DB.prepare("UPDATE inventory SET photos = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify([...order, ...rest]), now(), id).run();
  return h.json({ ok: true, item: toItem(await getItemRow(env, id), url, true) }, 200, cors);
}

/* ---------------- helpers ---------------- */

function readFields(body, h, creating) {
  if (!body || typeof body !== "object") return { error: "The request could not be read." };
  const v = {};
  const str = (k, max) => { if (body[k] !== undefined) v[k] = h.clip(h.clean(body[k]), max); };
  str("title", 120); str("platform", 40); str("condition", 40); str("includes", 300);
  if (body.description !== undefined) v.description = String(body.description || "").replace(/\r\n/g, "\n").trim().slice(0, 2000);
  if (body.price !== undefined) {
    const p = Math.round(Number(body.price));
    if (!Number.isFinite(p) || p < 0 || p > 100000) return { error: "Price must be a whole dollar amount." };
    v.price = p;
  }
  if (body.warrantyDays !== undefined) {
    const w = Math.round(Number(body.warrantyDays));
    if (!Number.isFinite(w) || w < 0 || w > 365) return { error: "Warranty must be between 0 and 365 days." };
    v.warrantyDays = w;
  }
  if (body.sort !== undefined) v.sort = Math.round(Number(body.sort)) || 0;
  if (body.status !== undefined) {
    if (!STATUSES.has(body.status)) return { error: "Unknown status." };
    v.status = body.status;
  }
  if (creating && !v.title) return { error: "Add a title for the listing." };
  if (!creating && v.title !== undefined && !v.title) return { error: "The title can't be empty." };
  return { values: v };
}

function toItem(r, url, admin) {
  const keys = parsePhotos(r.photos);
  return {
    id: r.id,
    title: r.title,
    platform: r.platform || "",
    condition: r.condition || "",
    price: r.price,
    warrantyDays: r.warranty_days,
    description: r.description || "",
    includes: r.includes || "",
    status: r.status,
    photos: admin ? keys.map((key) => ({ key, url: photoUrl(url, key) })) : keys.map((key) => photoUrl(url, key)),
    sort: r.sort,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    soldAt: r.sold_at || null
  };
}

function photoUrl(url, key) {
  return `${url.origin}/inventory/photo/${key}`;
}

function parsePhotos(value) {
  try {
    const a = JSON.parse(value || "[]");
    return Array.isArray(a) ? a.filter((k) => typeof k === "string") : [];
  } catch (e) {
    return [];
  }
}

async function getItemRow(env, id) {
  if (!id) return null;
  return env.DB.prepare("SELECT * FROM inventory WHERE id = ?").bind(id).first();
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

function sniffMatches(b, mime) {
  if (mime === "image/jpeg") return b[0] === 0xff && b[1] === 0xd8;
  if (mime === "image/png") return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (mime === "image/webp") return b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45;
  return false;
}

function randomId(len) {
  const chars = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => chars[b % chars.length]).join("");
}

function makeRef(prefix) {
  return prefix + randomId(5).toUpperCase();
}

function now() {
  return new Date().toISOString();
}
