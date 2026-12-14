// Eleventy builds the website: it takes the pages in /src, wraps each one in
// the shared header and footer, and writes the finished site to /_site.
// You should rarely need to touch this file.
import fs from "node:fs";
import crypto from "node:crypto";
import { imageSize } from "image-size";

export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
  for (const f of ["favicon-16.png", "favicon-32.png", "apple-touch-icon.png", "robots.txt", "CNAME", ".nojekyll"]) {
    eleventyConfig.addPassthroughCopy({ [`src/${f}`]: f });
  }
  // config.js is generated from site.json, so skip the template copy
  eleventyConfig.ignores.add("src/assets/js/config.js");

  // {{ "/assets/css/main.css" | asset }} -> "/assets/css/main.css?v=1a2b3c4d"
  // The version changes automatically whenever the file changes, so visitors
  // never get a stale copy. (Replaces the old manual ?v= bumping.)
  const cache = new Map();
  eleventyConfig.addFilter("asset", (p) => {
    if (!cache.has(p)) {
      let v = "0";
      const file = p.endsWith("/config.js") ? "src/_data/site.json" : "src" + p;
      try { v = crypto.createHash("md5").update(fs.readFileSync(file)).digest("hex").slice(0, 8); } catch {}
      cache.set(p, v);
    }
    return `${p.replace(/^\//, "")}?v=${cache.get(p)}`;
  });
  eleventyConfig.on("eleventy.before", () => cache.clear());

  // "252-320-1212" -> "+12523201212" for tap-to-call links
  eleventyConfig.addFilter("tel", (phone) => {
    const d = String(phone || "").replace(/\D/g, "");
    return d ? "+1" + d.slice(-10) : "";
  });
  eleventyConfig.addFilter("json", (v) => JSON.stringify(v, null, 2));
  // Google structured data: the business (same on every page) + page extras
  eleventyConfig.addFilter("ldgraph", (business, extra) =>
    JSON.stringify({ "@context": "https://schema.org", "@graph": [business].concat(extra || []) }));
  // FAQ list [{q, a}] -> FAQPage schema, using the exact visible text
  const strip = (h) => String(h).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  eleventyConfig.addFilter("faqSchema", (list) => ({
    "@type": "FAQPage",
    mainEntity: (list || []).map((f) => ({ "@type": "Question", name: strip(f.q), acceptedAnswer: { "@type": "Answer", text: strip(f.a) } })),
  }));
  // {% pic "bench-solder", "Alt text", "(max-width: 860px) 100vw, 40vw" %}
  // Finds bench-solder.webp plus any -th / -sm versions and writes a full
  // <img> with the right sizes, so phones download the small files.
  // Add "eager" as a 4th value for the first photo on a page.
  eleventyConfig.addShortcode("pic", (name, alt, sizes = "100vw", mode = "lazy", cls = "") => {
    const dir = "src/assets/img/";
    const set = [];
    for (const suf of ["-th", "-sm", ""]) {
      const f = `${name}${suf}.webp`;
      if (fs.existsSync(dir + f)) { const d = imageSize(fs.readFileSync(dir + f)); set.push({ f, w: d.width, h: d.height }); }
    }
    if (!set.length) throw new Error("Missing image: " + name);
    const full = set[set.length - 1];
    const fallback = set.find((s) => s.w >= 800) || full;
    const srcset = set.map((s) => `assets/img/${s.f} ${s.w}w`).join(", ");
    const load = mode === "eager" ? 'fetchpriority="high"' : mode === "defer"
      ? "" : 'loading="lazy" decoding="async"';
    const esc = (t) => String(t).replace(/"/g, "&quot;");
    if (mode === "defer") {
      return `<img src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-src="assets/img/${fallback.f}" data-srcset="${srcset}" sizes="${sizes}" width="${full.w}" height="${full.h}" alt="${esc(alt)}"${cls ? ` class="${cls}"` : ""}>`;
    }
    return `<img src="assets/img/${fallback.f}" srcset="${srcset}" sizes="${sizes}" width="${full.w}" height="${full.h}" alt="${esc(alt)}" ${load}${cls ? ` class="${cls}"` : ""}>`;
  });
  eleventyConfig.addFilter("year", () => new Date().getFullYear());

  return {
    dir: { input: "src", includes: "_includes", data: "_data", output: "_site" },
    templateFormats: ["njk", "html"],
    htmlTemplateEngine: "njk",
  };
}
