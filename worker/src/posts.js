/**
 * Guides (blog): public published posts for the site build, post images,
 * and the admin endpoints the owner uses from the private admin page.
 * Contract: ../GUIDES_API.md. Storage: D1 (tables in migrations/006-posts.sql).
 * Images are stored in D1 as small, browser-resized images.
 */

const STATUSES = new Set(["draft", "published"]);
const MAX_IMAGES = 30;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/webp", "image/jpeg", "image/png"]);
const MAX_TITLE = 140;
const MAX_SUMMARY = 300;
const MAX_CATEGORY = 40;
const MAX_BODY = 40000;
const MAX_SLUG = 80;
const MAX_COVER = 500;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function handlePosts(request, env, cors, url, h) {
  const path = url.pathname;
  const method = request.method;

  if (!env.DB) return h.json({ ok: false, error: "Guides storage is not configured." }, 500, cors);

  // ---------- public ----------
  if (path === "/posts" && method === "GET") return listPublic(env, cors, url, h);

  if (path.startsWith("/posts/image/") && method === "GET") {
    return serveImage(env, path.slice("/posts/image/".length));
  }

  if (path.startsWith("/posts/") && method === "GET") {
    const slug = decodeURIComponent(path.slice("/posts/".length));
    if (!SLUG_RE.test(slug) || slug.length > MAX_SLUG) return h.json({ ok: false, error: "Guide not found." }, 404, cors);
    const row = await env.DB.prepare("SELECT * FROM posts WHERE slug = ? AND status = 'published'").bind(slug).first();
    if (!row) return h.json({ ok: false, error: "Guide not found." }, 404, cors);
    const res = h.json({ ok: true, post: toPost(row, true) }, 200, cors);
    res.headers.set("Cache-Control", "public, max-age=60");
    return res;
  }

  // ---------- admin ----------
  if (path === "/admin/posts" || path.startsWith("/admin/posts/")) {
    const auth = h.requireAdmin(request, env);
    if (!auth.ok) return h.json({ ok: false, error: auth.error }, auth.status, cors);

    if (path === "/admin/posts" && method === "GET") return listAdmin(env, cors, h);
    if (path === "/admin/posts" && method === "POST") return createPost(request, env, cors, h);

    const parts = path.slice("/admin/posts/".length).split("/").map(decodeURIComponent);
    const id = parts[0];
    if (!id) return h.json({ ok: false, error: "Not found." }, 404, cors);

    if (parts.length === 1) {
      if (method === "PATCH") return updatePost(request, env, cors, h, id);
      if (method === "DELETE") {
        const post = await getPostRow(env, id);
        if (!post) return h.json({ ok: false, error: "Guide not found." }, 404, cors);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM post_images WHERE post_id = ?").bind(id),
          env.DB.prepare("DELETE FROM posts WHERE id = ?").bind(id)
        ]);
        return h.json({ ok: true }, 200, cors);
      }
    }

    if (parts[1] === "images") {
      if (parts.length === 2 && method === "POST") return addImage(request, env, cors, url, h, id);
      if (parts.length === 3 && method === "DELETE") {
        const post = await getPostRow(env, id);
        if (!post) return h.json({ ok: false, error: "Guide not found." }, 404, cors);
        const key = parts[2];
        const res = await env.DB.prepare("DELETE FROM post_images WHERE key = ? AND post_id = ?").bind(key, id).run();
        if (!res.meta || !res.meta.changes) return h.json({ ok: false, error: "Image not found." }, 404, cors);
        // A deleted image can't stay the cover.
        if (post.cover && post.cover === imageUrl(url, key)) {
          await env.DB.prepare("UPDATE posts SET cover = '', updated_at = ? WHERE id = ?").bind(now(), id).run();
        }
        return h.json({ ok: true }, 200, cors);
      }
    }
  }

  return h.json({ ok: false, error: "Not found." }, 404, cors);
}

/* ---------------- public ---------------- */

async function listPublic(env, cors, url, h) {
  const full = url.searchParams.get("full") === "1";
  const { results } = await env.DB.prepare(
    "SELECT * FROM posts WHERE status = 'published' ORDER BY published_at DESC, created_at DESC"
  ).all();
  const res = h.json({ ok: true, posts: (results || []).map((r) => toPost(r, full)) }, 200, cors);
  res.headers.set("Cache-Control", "public, max-age=60");
  return res;
}

async function serveImage(env, key) {
  if (!/^im_[a-z0-9]{8,24}$/.test(key)) return new Response("Not found", { status: 404 });
  const row = await env.DB.prepare("SELECT mime, data FROM post_images WHERE key = ?").bind(key).first();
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

/* ---------------- admin ---------------- */

async function listAdmin(env, cors, h) {
  const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY updated_at DESC").all();
  return h.json({ ok: true, posts: (results || []).map((r) => toPost(r, true)) }, 200, cors);
}

async function createPost(request, env, cors, h) {
  const body = await readJson(request, 256 * 1024);
  const fields = readFields(body, h, true);
  if (fields.error) return h.json({ ok: false, error: fields.error }, 400, cors);
  const v = fields.values;
  const id = randomId(6);
  const t = now();
  const status = v.status ?? "draft";
  const base = v.slug || slugify(v.title) || "guide-" + id;

  // Slug comes from `slug` or the title; a taken slug gets -2, -3… appended.
  // Retry covers two creates racing for the same slug (UNIQUE constraint).
  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = await uniqueSlug(env, base, id);
    try {
      await env.DB.prepare(
        `INSERT INTO posts (id, slug, title, summary, category, body, cover, status, created_at, updated_at, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, slug, v.title, v.summary ?? "", v.category ?? "", v.body ?? "", v.cover ?? "", status, t, t,
        status === "published" ? t : null).run();
      return h.json({ ok: true, post: toPost(await getPostRow(env, id), true) }, 200, cors);
    } catch (e) {
      if (!/UNIQUE/i.test(String(e && e.message))) throw e;
    }
  }
  return h.json({ ok: false, error: "Could not pick a free link for this guide. Try a different title." }, 409, cors);
}

async function updatePost(request, env, cors, h, id) {
  const existing = await getPostRow(env, id);
  if (!existing) return h.json({ ok: false, error: "Guide not found." }, 404, cors);
  const body = await readJson(request, 256 * 1024);
  const fields = readFields(body, h, false);
  if (fields.error) return h.json({ ok: false, error: fields.error }, 400, cors);
  const v = fields.values;

  if (v.slug !== undefined && v.slug !== existing.slug) {
    const taken = await env.DB.prepare("SELECT id FROM posts WHERE slug = ? AND id != ?").bind(v.slug, id).first();
    if (taken) return h.json({ ok: false, error: "Another guide already uses that link. Pick a different one." }, 409, cors);
  }

  const cols = { title: "title", slug: "slug", summary: "summary", category: "category", body: "body", cover: "cover", status: "status" };
  const sets = [];
  const args = [];
  for (const [k, col] of Object.entries(cols)) {
    if (v[k] !== undefined) { sets.push(`${col} = ?`); args.push(v[k]); }
  }
  // publishedAt is set the first time a post is published and kept afterwards.
  if (v.status === "published" && !existing.published_at) {
    sets.push("published_at = ?");
    args.push(now());
  }
  sets.push("updated_at = ?");
  args.push(now(), id);
  try {
    await env.DB.prepare(`UPDATE posts SET ${sets.join(", ")} WHERE id = ?`).bind(...args).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) {
      return h.json({ ok: false, error: "Another guide already uses that link. Pick a different one." }, 409, cors);
    }
    throw e;
  }
  return h.json({ ok: true, post: toPost(await getPostRow(env, id), true) }, 200, cors);
}

async function addImage(request, env, cors, url, h, id) {
  const post = await getPostRow(env, id);
  if (!post) return h.json({ ok: false, error: "Guide not found." }, 404, cors);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM post_images WHERE post_id = ?").bind(id).first();
  if (count && count.n >= MAX_IMAGES) return h.json({ ok: false, error: `A guide can have up to ${MAX_IMAGES} photos.` }, 400, cors);

  const body = await readJson(request, 3 * 1024 * 1024);
  if (!body) return h.json({ ok: false, error: "The photo could not be read. Try a smaller photo." }, 413, cors);
  const mime = String(body.mime || "");
  if (!IMAGE_TYPES.has(mime)) return h.json({ ok: false, error: "Photos must be JPEG, PNG or WebP." }, 400, cors);

  let bytes;
  try {
    const bin = atob(String(body.data || ""));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (e) {
    return h.json({ ok: false, error: "The photo could not be read." }, 400, cors);
  }
  if (!bytes.length) return h.json({ ok: false, error: "The photo is empty." }, 400, cors);
  if (bytes.length > MAX_IMAGE_BYTES) return h.json({ ok: false, error: "That photo is too large. It should be under 1.5 MB after resizing." }, 413, cors);
  if (!sniffMatches(bytes, mime)) return h.json({ ok: false, error: "That file isn't a valid image." }, 400, cors);

  const key = "im_" + randomId(12);
  await env.DB.prepare("INSERT INTO post_images (key, post_id, mime, data, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(key, id, mime, bytes, now()).run();
  return h.json({ ok: true, image: { key, url: imageUrl(url, key) } }, 200, cors);
}

/* ---------------- helpers ---------------- */

function readFields(body, h, creating) {
  if (!body || typeof body !== "object") return { error: "The request could not be read." };
  const v = {};
  const tooLong = (label, max) => ({ error: `${label} can be at most ${max} characters.` });

  if (body.title !== undefined) {
    v.title = h.clean(body.title).replace(/\s+/g, " ");
    if (v.title.length > MAX_TITLE) return tooLong("The title", MAX_TITLE);
  }
  if (body.summary !== undefined) {
    v.summary = h.clean(body.summary).replace(/\s+/g, " ");
    if (v.summary.length > MAX_SUMMARY) return tooLong("The summary", MAX_SUMMARY);
  }
  if (body.category !== undefined) {
    v.category = h.clean(body.category).replace(/\s+/g, " ");
    if (v.category.length > MAX_CATEGORY) return tooLong("The category", MAX_CATEGORY);
  }
  if (body.body !== undefined) {
    if (typeof body.body !== "string") return { error: "The guide text could not be read." };
    v.body = body.body.replace(/\r\n?/g, "\n").trim();
    if (v.body.length > MAX_BODY) return tooLong("The guide text", MAX_BODY);
  }
  if (body.cover !== undefined) {
    v.cover = h.clean(body.cover);
    if (v.cover.length > MAX_COVER) return { error: "The cover image link is too long." };
    if (v.cover && !/^https?:\/\/[^\s"'<>]+$/i.test(v.cover)) return { error: "The cover image must be a web link." };
  }
  if (body.slug !== undefined && !(creating && h.clean(body.slug) === "")) {
    if (typeof body.slug !== "string") return { error: "The link could not be read." };
    v.slug = slugify(body.slug);
    if (!v.slug || !SLUG_RE.test(v.slug)) return { error: "The link needs at least one letter or number." };
  }
  if (body.status !== undefined) {
    if (!STATUSES.has(body.status)) return { error: "Unknown status." };
    v.status = body.status;
  }
  if (creating && !v.title) return { error: "Add a title for the guide." };
  if (!creating && v.title !== undefined && !v.title) return { error: "The title can't be empty." };
  return { values: v };
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
}

async function uniqueSlug(env, base, id) {
  const { results } = await env.DB.prepare("SELECT slug FROM posts WHERE (slug = ? OR slug LIKE ?) AND id != ?")
    .bind(base, base.slice(0, MAX_SLUG - 2) + "-%", id).all();
  const taken = new Set((results || []).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const suffix = "-" + n;
    const candidate = base.slice(0, MAX_SLUG - suffix.length).replace(/-+$/g, "") + suffix;
    if (!taken.has(candidate)) return candidate;
  }
  return base.slice(0, MAX_SLUG - 7) + "-" + randomId(6);
}

function toPost(r, withBody) {
  const post = {
    id: r.id,
    slug: r.slug,
    title: r.title,
    summary: r.summary || "",
    category: r.category || "",
    cover: r.cover || "",
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    publishedAt: r.published_at || null
  };
  if (withBody) post.body = r.body || "";
  return post;
}

function imageUrl(url, key) {
  return `${url.origin}/posts/image/${key}`;
}

async function getPostRow(env, id) {
  if (!id) return null;
  return env.DB.prepare("SELECT * FROM posts WHERE id = ?").bind(id).first();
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

function now() {
  return new Date().toISOString();
}
