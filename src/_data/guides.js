// Loads the published guides from the backend when the site is built, so each
// guide becomes a real HTML page Google can read. See worker/GUIDES_API.md.
//
// - GUIDES_API: use a different backend address (default: apiBase in site.json)
// - GUIDES_FILE: read posts from a local JSON file instead (for testing)
// - On GitHub (CI is set) a failed fetch stops the build, so the live site
//   stays as it was instead of being replaced by one with the guides missing.
//   On your own computer it just warns and builds without guides.
import fs from "node:fs";

const site = JSON.parse(fs.readFileSync(new URL("./site.json", import.meta.url)));

const clean = (list) => (Array.isArray(list) ? list : [])
  .filter((p) => p && p.slug && p.title && /^[a-z0-9-]{1,80}$/.test(p.slug))
  .sort((a, b) => String(b.publishedAt || b.createdAt || "").localeCompare(String(a.publishedAt || a.createdAt || "")));

export default async function () {
  if (process.env.GUIDES_FILE) {
    const data = JSON.parse(fs.readFileSync(process.env.GUIDES_FILE, "utf8"));
    return clean(Array.isArray(data) ? data : data.posts);
  }

  const url = `${(process.env.GUIDES_API || site.apiBase).replace(/\/+$/, "")}/posts?full=1`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.ok !== true || !Array.isArray(data.posts)) throw new Error("unexpected response");
    return clean(data.posts);
  } catch (err) {
    const msg = `Could not load guides from ${url}: ${err.message || err}`;
    if (process.env.CI) throw new Error(msg + " (stopping the build so the live site stays up)");
    console.warn(`[guides] ${msg}. Building without guides.`);
    return [];
  }
}
