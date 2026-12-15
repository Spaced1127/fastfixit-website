/* FastFixIt Electronics — admin "Guides" (blog) editor.
   Contract: worker/GUIDES_API.md. Shares the admin token with admin.js through
   sessionStorage ("ffi-admin-token") and joins the tab bar that admin-sale.js runs.
   Everything from the API is rendered with textContent; the only innerHTML is the
   markdown-it preview, which runs with raw HTML turned off. */
(function () {
  "use strict";

  var config = window.FFI_CONFIG || {};
  var TOKEN_KEY = "ffi-admin-token";
  var TAB_FLAG = "ffi-admin-tab-guides";
  var LOCAL_PREFIX = "ffi-guide-local:";
  var MAX_EDGE = 1600;
  var MAX_BYTES = 1.5 * 1024 * 1024;
  var MAX_IMAGES = 30;
  var DEFAULT_ALT = "Photo";

  var apiBase = String(config.apiBase || "").trim();
  if (!apiBase && config.formEndpoint) {
    try { apiBase = new URL(config.formEndpoint).origin; } catch (e) { apiBase = ""; }
  }
  apiBase = apiBase.replace(/\/+$/, "");
  var siteUrl = String(config.siteUrl || window.location.origin).replace(/\/+$/, "");

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var tokenForm = $("[data-token-form]");
  var alertBox = $("[data-admin-alert]");
  var signoutButton = $("[data-admin-signout]");
  var tab = $("#tab-guides");
  var panel = $("[data-panel=guides]");
  if (!tab || !panel) return;
  var otherPanels = $$("[role=tabpanel][data-panel]").filter(function (p) { return p !== panel; });

  var el = {
    status: $("[data-g-status]"),
    newDraft: $("[data-g-newdraft]"),
    newDraftText: $("[data-g-newdraft-text]"),
    newDraftRestore: $("[data-g-newdraft-restore]"),
    newDraftDiscard: $("[data-g-newdraft-discard]"),
    toolbar: $("[data-g-toolbar]"),
    add: $("[data-g-new]"),
    refresh: $("[data-g-refresh]"),
    form: $("[data-g-form]"),
    formTitle: $("[data-g-form-title]"),
    restore: $("[data-g-restore]"),
    restoreText: $("[data-g-restore-text]"),
    restoreYes: $("[data-g-restore-yes]"),
    restoreNo: $("[data-g-restore-no]"),
    title: $("#g-title"),
    category: $("#g-category"),
    summary: $("#g-summary"),
    summaryCount: $("[data-g-summary-count]"),
    slug: $("#g-slug"),
    url: $("[data-g-url]"),
    slugWarn: $("[data-g-slugwarn]"),
    coverNow: $("[data-g-cover-now]"),
    coverChoices: $("[data-g-cover-choices]"),
    coverFile: $("[data-g-cover-file]"),
    coverRemove: $("[data-g-cover-remove]"),
    tools: $("[data-g-tools]"),
    photoToggle: $("[data-g-photo-toggle]"),
    photoMenu: $("[data-g-photo-menu]"),
    photoFiles: $$("[data-g-photo-file]"),
    previewToggle: $("[data-g-preview-toggle]"),
    progress: $("[data-g-progress]"),
    body: $("[data-g-body]"),
    preview: $("[data-g-preview]"),
    done: $("[data-g-done]"),
    doneText: $("[data-g-done-text]"),
    doneLink: $("[data-g-done-link]"),
    formErr: $("[data-g-formerr]"),
    publish: $("[data-g-publish]"),
    save: $("[data-g-save]"),
    unpublish: $("[data-g-unpublish]"),
    close: $("[data-g-close]"),
    del: $("[data-g-delete]"),
    confirm: $("[data-g-confirm]"),
    confirmQ: $("[data-g-confirm-q]"),
    confirmYes: $("[data-g-confirm-yes]"),
    confirmNo: $("[data-g-confirm-no]"),
    empty: $("[data-g-empty]"),
    list: $("[data-g-list]")
  };

  var state = {
    posts: [],
    loaded: false,
    loading: false,
    signedIn: false,
    open: false,
    post: null,        // post being edited (null = new, not yet on the server)
    slugAuto: true,    // slug follows the title until the owner edits it
    cover: "",
    dirty: false,
    busy: false,
    sel: { start: 0, end: 0 },
    localTimer: 0,
    md: null
  };

  /* ---------- helpers ---------- */

  function node(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }

  function formatDate(value, withTime) {
    if (!value) return "";
    try {
      var opts = { month: "short", day: "numeric" };
      if (withTime) { opts.hour = "numeric"; opts.minute = "2-digit"; }
      if (new Date(value).getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
      return new Intl.DateTimeFormat("en-US", opts).format(new Date(value));
    } catch (e) { return String(value); }
  }

  function slugify(text) {
    return String(text || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80)
      .replace(/-+$/g, "");
  }

  function guideUrl(slug) { return siteUrl + "/guides/" + (slug || "your-guide") + ".html"; }

  function setStatus(message, kind) {
    el.status.textContent = message || "";
    el.status.className = "sale-status" + (message ? (kind === "error" ? " alert" : " note") : "");
  }

  function setFormError(message) {
    el.formErr.textContent = message || "";
    el.formErr.hidden = !message;
    if (message) el.formErr.scrollIntoView({ block: "nearest" });
  }

  function showDone(message, slug) {
    el.doneText.textContent = message || "";
    el.done.hidden = !message;
    if (slug) {
      el.doneLink.href = guideUrl(slug);
      el.doneLink.textContent = guideUrl(slug);
      el.doneLink.hidden = false;
    } else {
      el.doneLink.hidden = true;
    }
    if (message) el.done.scrollIntoView({ block: "nearest" });
  }

  /* ---------- API ---------- */

  function AuthError() { this.message = "Token rejected — paste it again."; this.auth = true; }
  AuthError.prototype = Object.create(Error.prototype);

  function api(method, path, body) {
    if (!apiBase) return Promise.reject(new Error("Set apiBase in assets/js/config.js to the Worker URL."));
    var headers = { Authorization: "Bearer " + getToken() };
    var init = { method: method, headers: headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return fetch(apiBase + path, init).then(
      function (response) {
        return response.json().catch(function () { return null; }).then(function (result) {
          if (response.status === 401 || response.status === 403) {
            onAuthFailed();
            throw new AuthError();
          }
          if (!response.ok || !result || !result.ok) {
            var msg = (result && result.error) || "";
            if (!msg) {
              msg = response.status === 413 ? "That photo is too large." :
                response.status === 404 ? "That guide no longer exists. Tap Refresh." :
                "The server had a problem (error " + response.status + "). Try again.";
            }
            var err = new Error(msg);
            err.status = response.status;
            throw err;
          }
          return result;
        });
      },
      function () {
        throw new Error("Can't reach the server. Your writing is kept on this phone. Check your connection and try again.");
      }
    );
  }

  function onAuthFailed() {
    state.loaded = false;
    saveLocalNow(); // keep the writing before the editor closes
    if (signoutButton) signoutButton.click(); // admin.js clears the token and shows the token form
    if (alertBox) {
      alertBox.textContent = "Token rejected — paste it again. Your guide writing is kept on this phone.";
      alertBox.hidden = false;
      alertBox.focus();
    }
  }

  /* ---------- tab + sign-in (admin-sale.js runs the tab bar) ---------- */

  function syncTab() {
    var on = state.signedIn && tab.getAttribute("aria-selected") === "true";
    panel.hidden = !on;
    if (on) {
      otherPanels.forEach(function (p) { p.hidden = true; });
      try { sessionStorage.setItem(TAB_FLAG, "1"); } catch (e) { /* ignore */ }
      if (!state.loaded && !state.loading) loadPosts();
    } else if (state.signedIn) {
      try { sessionStorage.removeItem(TAB_FLAG); } catch (e) { /* ignore */ }
    }
  }

  function syncGate() {
    var signedIn = Boolean(tokenForm && tokenForm.hidden && getToken());
    if (signedIn === state.signedIn) return;
    state.signedIn = signedIn;
    if (signedIn) {
      var wasGuides = false;
      try { wasGuides = sessionStorage.getItem(TAB_FLAG) === "1"; } catch (e) { wasGuides = false; }
      if (wasGuides && tab.getAttribute("aria-selected") !== "true") tab.click();
      syncTab();
    } else {
      panel.hidden = true;
      if (state.open) closeEditor(true);
      state.loaded = false;
      state.posts = [];
      el.list.textContent = "";
      setStatus("");
    }
  }

  if (window.MutationObserver) {
    new MutationObserver(syncTab).observe(tab, { attributes: true, attributeFilter: ["aria-selected"] });
    if (tokenForm) new MutationObserver(syncGate).observe(tokenForm, { attributes: true, attributeFilter: ["hidden"] });
  }
  tab.addEventListener("click", function () { window.setTimeout(syncTab, 0); });
  panel.hidden = true;
  syncGate();

  /* ---------- local copy (survives a dropped connection or closed tab) ---------- */

  function localKey(id) { return LOCAL_PREFIX + (id || "new"); }

  function readLocal(id) {
    try {
      var raw = localStorage.getItem(localKey(id));
      var v = raw ? JSON.parse(raw) : null;
      return v && v.fields ? v : null;
    } catch (e) { return null; }
  }

  function writeLocal(id, fields) {
    try { localStorage.setItem(localKey(id), JSON.stringify({ fields: fields, savedAt: new Date().toISOString() })); } catch (e) { /* full or blocked */ }
  }

  function clearLocal(id) {
    try { localStorage.removeItem(localKey(id)); } catch (e) { /* ignore */ }
  }

  function saveLocalNow() {
    window.clearTimeout(state.localTimer);
    if (!state.open || !state.dirty) return;
    writeLocal(state.post && state.post.id, readFields());
  }

  function scheduleLocal() {
    window.clearTimeout(state.localTimer);
    state.localTimer = window.setTimeout(saveLocalNow, 600);
  }

  function hasContent(f) { return Boolean(f && (f.title || f.summary || f.body)); }

  function sameFields(a, b) {
    return ["title", "category", "summary", "slug", "body", "cover"].every(function (k) {
      return String(a[k] || "") === String(b[k] || "");
    });
  }

  window.addEventListener("pagehide", saveLocalNow);
  document.addEventListener("visibilitychange", function () { if (document.hidden) saveLocalNow(); });

  /* ---------- load + list ---------- */

  function loadPosts() {
    if (!getToken()) return Promise.resolve();
    state.loading = true;
    if (!state.loaded) setStatus("Loading…");
    return api("GET", "/admin/posts")
      .then(function (result) {
        state.posts = result.posts || [];
        state.loaded = true;
        setStatus("");
        renderList();
      })
      .catch(function (error) {
        if (!error.auth) setStatus(error.message, "error");
      })
      .then(function () { state.loading = false; });
  }

  function renderList() {
    el.list.textContent = "";
    var listVisible = !state.open;
    el.empty.hidden = !listVisible || !state.loaded || state.posts.length !== 0;

    var local = readLocal(null);
    el.newDraft.hidden = !listVisible || !hasContent(local && local.fields);
    if (!el.newDraft.hidden) {
      el.newDraftText.textContent = "You have an unsaved new guide" +
        (local.fields.title ? " (“" + local.fields.title + "”)" : "") + " from " + formatDate(local.savedAt, true) + ".";
    }

    state.posts.forEach(function (post) {
      var card = node("button", "g-item");
      card.type = "button";
      card.setAttribute("data-status", post.status);
      var head = node("span", "g-item__head");
      head.appendChild(node("span", "g-badge", post.status === "published" ? "Published" : "Draft"));
      if (post.category) head.appendChild(node("span", "g-item__cat", post.category));
      card.appendChild(head);
      card.appendChild(node("span", "g-item__title", post.title || "Untitled"));
      var sub = "Updated " + formatDate(post.updatedAt, true);
      if (readLocal(post.id)) sub += " · unsaved changes on this phone";
      card.appendChild(node("span", "g-item__sub", sub));
      card.addEventListener("click", function () { openEditor(post); });
      el.list.appendChild(card);
    });
  }

  /* ---------- editor ---------- */

  function serverFields(post) {
    return {
      title: post ? post.title || "" : "",
      category: post ? post.category || "" : "Guide",
      summary: post ? post.summary || "" : "",
      slug: post ? post.slug || "" : "",
      body: post ? post.body || "" : "",
      cover: post ? post.cover || "" : ""
    };
  }

  function readFields() {
    return {
      title: el.title.value.trim(),
      category: el.category.value.trim(),
      summary: el.summary.value.trim(),
      slug: slugify(el.slug.value),
      body: el.body.value,
      cover: state.cover
    };
  }

  function fillFields(f) {
    el.title.value = f.title || "";
    el.category.value = f.category || "";
    el.summary.value = f.summary || "";
    el.slug.value = f.slug || "";
    el.body.value = f.body || "";
    state.cover = f.cover || "";
  }

  function autoSlugFor(post) {
    if (!post) return true;
    if (post.publishedAt) return false;
    var base = slugify(post.title);
    return post.slug === base || /^untitled-guide(-\d+)?$/.test(post.slug) ||
      (base && new RegExp("^" + base.replace(/[-]/g, "\\-") + "-\\d+$").test(post.slug));
  }

  function openEditor(post, restoreNew) {
    state.post = post || null;
    state.open = true;
    state.dirty = false;
    state.slugAuto = autoSlugFor(post);
    fillFields(serverFields(post));
    state.sel = { start: el.body.value.length, end: el.body.value.length };
    if (state.slugAuto) el.slug.value = slugify(el.title.value) || (post ? post.slug : "");

    setFormError("");
    showDone("");
    hideConfirm();
    setPreview(false);
    setPhotoMenu(false);
    el.progress.textContent = "";
    setStatus("");

    var local = readLocal(post && post.id);
    el.restore.hidden = true;
    if (local && restoreNew) {
      applyLocal(local);
    } else if (local && hasContent(local.fields) && !sameFields(local.fields, serverFields(post))) {
      el.restoreText.textContent = "This phone has unsaved writing for this guide from " + formatDate(local.savedAt, true) + ".";
      el.restore.hidden = false;
    } else if (local) {
      clearLocal(post && post.id);
    }

    el.form.hidden = false;
    el.toolbar.hidden = true;
    el.list.hidden = true;
    el.empty.hidden = true;
    el.newDraft.hidden = true;
    paintEditor();
    window.scrollTo(0, el.form.getBoundingClientRect().top + window.pageYOffset - 16);
    el.formTitle.focus({ preventScroll: true });
  }

  function applyLocal(local) {
    fillFields(local.fields);
    state.slugAuto = state.slugAuto && (local.fields.slug === slugify(local.fields.title) || !local.fields.slug);
    if (state.slugAuto) el.slug.value = slugify(el.title.value);
    state.dirty = true;
    el.restore.hidden = true;
    paintEditor();
  }

  function closeEditor(silent) {
    saveLocalNow();
    state.open = false;
    state.post = null;
    state.dirty = false;
    el.form.hidden = true;
    el.toolbar.hidden = false;
    el.list.hidden = false;
    hideConfirm();
    if (!silent && state.loaded) renderList();
  }

  function paintEditor() {
    var post = state.post;
    var published = post && post.status === "published";
    el.formTitle.textContent = post ? (published ? "Edit published guide" : "Edit draft") : "New guide";
    el.publish.textContent = published ? "Save changes" : "Publish";
    el.save.hidden = Boolean(published);
    el.unpublish.hidden = !published;
    el.del.hidden = !post;
    paintSummaryCount();
    paintSlug();
    paintCover();
  }

  function paintSummaryCount() {
    var n = el.summary.value.length;
    el.summaryCount.textContent = n + " / 300";
    el.summaryCount.classList.toggle("is-near", n > 270);
  }

  function paintSlug() {
    var slug = slugify(el.slug.value);
    el.url.textContent = "Address: " + guideUrl(slug);
    var post = state.post;
    var changed = post && post.status === "published" && slug && slug !== post.slug;
    el.slugWarn.hidden = !changed;
    if (changed) {
      el.slugWarn.textContent = "Heads up: this guide is already live at /guides/" + post.slug +
        ".html. Changing the link means that old address stops working (shared links and Google results will show “page not found”).";
    }
  }

  /* Images already uploaded for this guide, in the order they appear in the text. */
  function bodyImages() {
    var re = /!\[[^\]]*\]\(([^)\s]+)\)/g;
    var seen = {};
    var out = [];
    var m;
    var text = el.body.value;
    while ((m = re.exec(text))) {
      var u = m[1];
      if (u.indexOf("/posts/image/") !== -1 && !seen[u]) { seen[u] = true; out.push(u); }
    }
    return out;
  }

  function paintCover() {
    el.coverNow.textContent = "";
    if (state.cover) {
      var img = node("img");
      img.src = state.cover;
      img.alt = "Current cover";
      el.coverNow.appendChild(img);
    } else {
      el.coverNow.appendChild(node("span", "g-cover__none", "No cover yet"));
    }
    el.coverRemove.hidden = !state.cover;

    el.coverChoices.textContent = "";
    var choices = bodyImages().filter(function (u) { return u !== state.cover; });
    choices.forEach(function (u, i) {
      var li = node("li");
      var b = node("button", "g-cover__pick");
      b.type = "button";
      b.setAttribute("aria-label", "Use photo " + (i + 1) + " from the guide as the cover");
      var img = node("img");
      img.src = u;
      img.alt = "";
      img.loading = "lazy";
      b.appendChild(img);
      b.addEventListener("click", function () { setCover(u); });
      li.appendChild(b);
      el.coverChoices.appendChild(li);
    });
  }

  function setCover(u) {
    state.cover = u || "";
    markDirty();
    paintCover();
  }

  function markDirty() {
    state.dirty = true;
    showDone("");
    scheduleLocal();
  }

  /* ---------- field events ---------- */

  el.title.addEventListener("input", function () {
    if (state.slugAuto) el.slug.value = slugify(el.title.value);
    paintSlug();
    markDirty();
  });
  el.category.addEventListener("input", markDirty);
  el.summary.addEventListener("input", function () { paintSummaryCount(); markDirty(); });
  el.slug.addEventListener("input", function () {
    state.slugAuto = false;
    paintSlug();
    markDirty();
  });
  el.slug.addEventListener("blur", function () {
    var s = slugify(el.slug.value);
    if (!s) {
      state.slugAuto = true;
      s = slugify(el.title.value) || (state.post ? state.post.slug : "");
    }
    el.slug.value = s;
    paintSlug();
  });
  el.body.addEventListener("input", function () { markDirty(); });
  el.body.addEventListener("change", paintCover);
  ["select", "keyup", "mouseup", "blur", "input", "touchend"].forEach(function (type) {
    el.body.addEventListener(type, rememberSelection);
  });
  function rememberSelection() {
    state.sel = { start: el.body.selectionStart || 0, end: el.body.selectionEnd || 0 };
  }

  el.restoreYes.addEventListener("click", function () {
    var local = readLocal(state.post && state.post.id);
    if (local) applyLocal(local);
    el.title.focus();
  });
  el.restoreNo.addEventListener("click", function () {
    clearLocal(state.post && state.post.id);
    el.restore.hidden = true;
  });
  el.newDraftRestore.addEventListener("click", function () { openEditor(null, true); });
  el.newDraftDiscard.addEventListener("click", function () {
    clearLocal(null);
    renderList();
  });

  el.form.addEventListener("submit", function (event) { event.preventDefault(); });

  /* ---------- formatting toolbar ---------- */

  // Insert text at a range. execCommand keeps the phone's undo working; setRangeText is the fallback.
  function replaceRange(start, end, text, selStart, selEnd) {
    var ta = el.body;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    var ok = false;
    if (document.activeElement === ta) {
      try { ok = document.execCommand && document.execCommand("insertText", false, text); } catch (e) { ok = false; }
    }
    if (!ok || ta.value.slice(start, start + text.length) !== text) {
      ta.setRangeText(text, start, end, "end");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }
    ta.setSelectionRange(start + selStart, start + selEnd);
    rememberSelection();
  }

  function lineStart(text, i) { return text.lastIndexOf("\n", i - 1) + 1; }

  function fmt(kind) {
    if (state.previewing) setPreview(false);
    var ta = el.body;
    var text = ta.value;
    var s = Math.min(state.sel.start, text.length);
    var e = Math.min(Math.max(state.sel.end, s), text.length);
    var picked = text.slice(s, e);
    el.progress.textContent = "";

    if (kind === "bold") {
      var b = picked || "bold text";
      replaceRange(s, e, "**" + b + "**", 2, 2 + b.length);
    } else if (kind === "link") {
      el.progress.textContent = "Link added: the words go in [ ], the web address goes after https:// in ( ).";
      if (picked && /^https?:\/\/\S+$/.test(picked)) {
        replaceRange(s, e, "[link text](" + picked + ")", 1, 10);
      } else {
        var label = picked || "link text";
        var inserted = "[" + label + "](https://)";
        // With chosen words, select the address so it can be typed; otherwise select the words.
        if (picked) replaceRange(s, e, inserted, label.length + 3, label.length + 11);
        else replaceRange(s, e, inserted, 1, 1 + label.length);
      }
    } else if (kind === "heading" || kind === "list") {
      var prefix = kind === "heading" ? "## " : "- ";
      var from = lineStart(text, s);
      var to = text.indexOf("\n", Math.max(e - (e > s && text[e - 1] === "\n" ? 1 : 0), s));
      if (to === -1) to = text.length;
      var block = text.slice(from, to);
      var lines = block.split("\n");
      var filled = lines.filter(function (l) { return l.trim(); });
      var allHave = filled.length > 0 && filled.every(function (l) { return l.indexOf(prefix) === 0; });
      var out = lines.map(function (l) {
        if (kind === "heading") l = l.replace(/^#{1,6}\s+/, "");
        if (allHave) return kind === "list" ? l.replace(/^- /, "") : l;
        if (kind === "list" && !l.trim() && lines.length > 1) return l;
        return prefix + (kind === "list" ? l.replace(/^[-*]\s+/, "") : l);
      }).join("\n");
      if (!block) out = allHave ? "" : prefix;
      // Headings and lists need a blank line before them to render as such.
      var before = "";
      if (!allHave && from > 0 && text.slice(Math.max(0, from - 2), from) !== "\n\n" &&
          !(kind === "list" && /^[-*] /.test(text.slice(lineStart(text, from - 1), from)))) before = "\n";
      replaceRange(from, to, before + out, before.length + out.length, before.length + out.length);
    }
    markDirty();
  }

  $$("[data-g-fmt]", el.tools).forEach(function (b) {
    // Keep the textarea's selection when the button is tapped.
    b.addEventListener("mousedown", function (ev) { ev.preventDefault(); });
    b.addEventListener("click", function () { fmt(b.getAttribute("data-g-fmt")); });
  });

  function setPhotoMenu(open) {
    el.photoMenu.hidden = !open;
    el.photoToggle.setAttribute("aria-expanded", open ? "true" : "false");
  }
  el.photoToggle.addEventListener("mousedown", function (ev) { ev.preventDefault(); });
  el.photoToggle.addEventListener("click", function () { setPhotoMenu(el.photoMenu.hidden); });

  /* ---------- preview ---------- */

  function markdown() {
    if (!state.md && window.markdownit) {
      state.md = window.markdownit({ html: false, linkify: true, breaks: false });
    }
    return state.md;
  }

  function setPreview(on) {
    state.previewing = on;
    el.previewToggle.setAttribute("aria-pressed", on ? "true" : "false");
    el.previewToggle.textContent = on ? "Edit" : "Preview";
    el.body.hidden = on;
    el.preview.hidden = !on;
    $$("[data-g-fmt], [data-g-photo-toggle]", el.tools).forEach(function (b) { b.disabled = on; });
    if (on) {
      setPhotoMenu(false);
      var md = markdown();
      el.preview.textContent = "";
      if (!el.body.value.trim()) {
        el.preview.appendChild(node("p", "muted", "Nothing written yet."));
      } else if (md) {
        el.preview.innerHTML = md.render(el.body.value); // raw HTML disabled in markdown-it
        $$("a", el.preview).forEach(function (a) { a.target = "_blank"; a.rel = "noopener"; });
        $$("img", el.preview).forEach(function (img) { img.loading = "lazy"; });
      } else {
        el.preview.appendChild(node("pre", "", el.body.value));
      }
    }
  }
  el.previewToggle.addEventListener("click", function () {
    setPreview(!state.previewing);
    if (!state.previewing) el.body.focus({ preventScroll: true });
  });

  /* ---------- saving ---------- */

  function setBusy(on) {
    state.busy = on;
    [el.publish, el.save, el.unpublish, el.close, el.del, el.coverRemove].forEach(function (b) { b.disabled = on; });
    el.photoFiles.concat([el.coverFile]).forEach(function (i) { i.disabled = on; });
    el.photoToggle.disabled = on || state.previewing;
  }

  function upsertLocal(post) {
    for (var i = 0; i < state.posts.length; i += 1) {
      if (state.posts[i].id === post.id) { state.posts[i] = post; return; }
    }
    state.posts.unshift(post);
  }

  // Avoid a 409 from an auto-made link by picking a free one from the loaded list.
  function freeSlug(slug, id) {
    var taken = {};
    state.posts.forEach(function (p) { if (p.id !== id) taken[p.slug] = true; });
    if (!taken[slug]) return slug;
    for (var n = 2; n < 1000; n += 1) {
      var c = slug.slice(0, 80 - String(n).length - 1).replace(/-+$/, "") + "-" + n;
      if (!taken[c]) return c;
    }
    return slug;
  }

  function payload(status) {
    var f = readFields();
    var data = { title: f.title, category: f.category, summary: f.summary, body: f.body, cover: f.cover };
    if (state.post) {
      var slug = f.slug || state.post.slug;
      data.slug = state.slugAuto ? freeSlug(slug, state.post.id) : slug;
    } else if (!state.slugAuto && f.slug) {
      data.slug = f.slug;
    }
    if (status) data.status = status;
    return data;
  }

  function validate() {
    $$(".has-error", el.form).forEach(function (f) { f.classList.remove("has-error"); });
    if (!el.title.value.trim()) {
      el.title.closest(".field").classList.add("has-error");
      setFormError("Add a title first.");
      el.title.focus();
      return false;
    }
    return true;
  }

  function afterSaved(post, sentFields) {
    var wasNew = !state.post;
    state.post = post;
    upsertLocal(post);
    if (wasNew) clearLocal(null);
    // Only drop the local copy if nothing was typed while the save was on its way.
    if (sameFields(readFields(), sentFields)) {
      clearLocal(post.id);
      state.dirty = false;
    } else {
      writeLocal(post.id, readFields());
    }
    if (el.slug.value !== post.slug && sameFields(readFields(), sentFields)) el.slug.value = post.slug;
    state.slugAuto = autoSlugFor(post) && state.slugAuto;
    paintEditor();
  }

  function save(status, button, busyText) {
    if (state.busy) return Promise.resolve(null);
    setFormError("");
    showDone("");
    if (!validate()) return Promise.resolve(null);
    var data = payload(status);
    var sent = readFields();
    var label = button.textContent;
    setBusy(true);
    button.textContent = busyText;
    var req = state.post
      ? api("PATCH", "/admin/posts/" + encodeURIComponent(state.post.id), data)
      : api("POST", "/admin/posts", data);
    return req
      .then(function (result) {
        afterSaved(result.post, sent);
        return result.post;
      })
      .catch(function (error) {
        saveLocalNow();
        if (!error.auth) setFormError("Couldn't save: " + error.message);
        return null;
      })
      .then(function (post) {
        setBusy(false);
        if (button.textContent === busyText) button.textContent = label;
        if (state.post) paintEditor();
        return post;
      });
  }

  el.save.addEventListener("click", function () {
    save(state.post ? state.post.status : "draft", el.save, "Saving…").then(function (post) {
      if (post) showDone("Draft saved. Only you can see it until you tap Publish.");
    });
  });

  el.publish.addEventListener("click", function () {
    var wasLive = state.post && state.post.status === "published";
    save("published", el.publish, wasLive ? "Saving…" : "Publishing…").then(function (post) {
      if (!post) return;
      showDone(wasLive
        ? "Saved. The live guide updates on the site within about 30 minutes."
        : "Published. It appears on the site within about 30 minutes.", post.slug);
    });
  });

  el.unpublish.addEventListener("click", function () {
    save("draft", el.unpublish, "Unpublishing…").then(function (post) {
      if (post) showDone("Unpublished. It's a draft again and leaves the site within about 30 minutes.");
    });
  });

  el.close.addEventListener("click", function () {
    var kept = state.dirty;
    closeEditor();
    if (kept) setStatus("Your unsaved changes are kept on this phone. Open the guide again to restore them.");
    el.add.focus();
  });

  /* ---------- delete (in-page confirm) ---------- */

  function hideConfirm() {
    el.confirm.hidden = true;
    $(".g-formbtns", el.form).hidden = false;
  }

  el.del.addEventListener("click", function () {
    if (!state.post) return;
    el.confirmQ.textContent = "Delete “" + (state.post.title || "this guide") + "” and its photos? " +
      (state.post.status === "published" ? "It comes off the site within about 30 minutes. " : "") + "This can't be undone.";
    $(".g-formbtns", el.form).hidden = true;
    el.confirm.hidden = false;
    el.confirmQ.focus();
  });
  el.confirmNo.addEventListener("click", function () {
    hideConfirm();
    el.del.focus();
  });
  el.confirmYes.addEventListener("click", function () {
    var post = state.post;
    if (!post) return;
    el.confirmYes.disabled = true;
    el.confirmNo.disabled = true;
    el.confirmYes.textContent = "Deleting…";
    api("DELETE", "/admin/posts/" + encodeURIComponent(post.id))
      .then(function () {
        clearLocal(post.id);
        state.posts = state.posts.filter(function (p) { return p.id !== post.id; });
        state.dirty = false;
        closeEditor();
        setStatus("Deleted “" + (post.title || "guide") + "”.");
      })
      .catch(function (error) {
        if (!error.auth) setFormError("Couldn't delete: " + error.message);
      })
      .then(function () {
        el.confirmYes.disabled = false;
        el.confirmNo.disabled = false;
        el.confirmYes.textContent = "Yes, delete";
      });
  });

  /* ---------- photos ---------- */

  // Photos need a guide on the server, so a new guide is saved as a draft first.
  function ensurePost() {
    if (state.post) return Promise.resolve(state.post);
    var data = payload("draft");
    if (!data.title) data.title = "Untitled guide";
    var sent = readFields();
    el.progress.textContent = "Saving a draft first…";
    return api("POST", "/admin/posts", data).then(function (result) {
      var post = result.post;
      var typedTitle = el.title.value.trim();
      afterSaved(post, sent);
      if (!typedTitle) {
        // Keep the title box empty so the owner still names it; the link follows the title later.
        el.title.value = "";
        state.slugAuto = true;
        el.slug.value = "";
        state.dirty = true;
        writeLocal(post.id, readFields());
        paintSlug();
      }
      return post;
    });
  }

  el.photoFiles.forEach(function (input) { input.addEventListener("change", onBodyPhotos); });
  function onBodyPhotos() {
    var files = Array.prototype.slice.call(this.files || []);
    this.value = "";
    if (!files.length || state.busy) return;
    setPhotoMenu(false);
    if (state.previewing) setPreview(false);
    uploadFiles(files, function (urls) {
      if (!urls.length) return;
      var text = el.body.value;
      var s = Math.min(state.sel.start, text.length);
      var e = Math.min(state.sel.end, text.length);
      // Each photo goes on its own paragraph.
      var before = s === 0 || text.slice(Math.max(0, s - 2), s) === "\n\n" ? "" : (text[s - 1] === "\n" ? "\n" : "\n\n");
      var after = e >= text.length ? "\n" : (text.slice(e, e + 2) === "\n\n" ? "" : (text[e] === "\n" ? "\n" : "\n\n"));
      var parts = urls.map(function (u) { return "![" + DEFAULT_ALT + "](" + u + ")"; });
      var insert = before + parts.join("\n\n") + after;
      // Select the last photo's description so typing replaces it.
      var lastStart = before.length + parts.slice(0, -1).join("\n\n").length + (parts.length > 1 ? 2 : 0) + 2;
      replaceRange(s, e, insert, lastStart, lastStart + DEFAULT_ALT.length);
      if (!state.cover) state.cover = urls[0];
      markDirty();
      paintCover();
      el.progress.textContent = (urls.length === 1 ? "Photo added." : urls.length + " photos added.") +
        " Type a short description of what it shows (it's selected).";
    });
  }

  el.coverFile.addEventListener("change", function () {
    var files = Array.prototype.slice.call(this.files || []).slice(0, 1);
    this.value = "";
    if (!files.length || state.busy) return;
    uploadFiles(files, function (urls) {
      if (urls[0]) {
        setCover(urls[0]);
        el.progress.textContent = "Cover photo added. Tap Save to keep it.";
      }
    });
  });
  el.coverRemove.addEventListener("click", function () { setCover(""); });

  function uploadFiles(files, done) {
    setFormError("");
    showDone("");
    var urls = [];
    var errors = [];
    var used = bodyImages().length;
    var room = Math.max(0, MAX_IMAGES - used);
    var skipped = Math.max(0, files.length - room);
    files = files.slice(0, room);
    if (!files.length) {
      setFormError("A guide can have up to " + MAX_IMAGES + " photos.");
      return;
    }
    setBusy(true);
    var chain = ensurePost();
    files.forEach(function (file, i) {
      chain = chain.then(function (post) {
        el.progress.textContent = "Uploading photo " + (i + 1) + " of " + files.length + "…";
        return preparePhoto(file)
          .then(function (photo) {
            return api("POST", "/admin/posts/" + encodeURIComponent(post.id) + "/images", photo);
          })
          .then(function (result) { if (result.image && result.image.url) urls.push(result.image.url); })
          .catch(function (error) {
            if (error.auth) throw error;
            errors.push("Photo " + (i + 1) + ": " + error.message);
          })
          .then(function () { return post; });
      });
    });
    chain
      .catch(function (error) {
        if (!error.auth) errors.push(error.message);
      })
      .then(function () {
        setBusy(false);
        el.progress.textContent = "";
        if (state.open) done(urls);
        if (skipped) errors.push(skipped + (skipped === 1 ? " photo was" : " photos were") + " skipped (" + MAX_IMAGES + " per guide).");
        if (errors.length) setFormError(errors.join(" "));
      });
  }

  /* ---------- image resize (same approach as admin-sale.js) ---------- */

  function decode(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: "from-image" }).catch(function () {
        return decodeWithImg(file);
      });
    }
    return decodeWithImg(file);
  }

  function decodeWithImg(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({ width: img.naturalWidth, height: img.naturalHeight, source: img, cleanup: function () { URL.revokeObjectURL(url); } });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("This photo's format can't be read. Try a JPEG or take the photo again."));
      };
      img.src = url; // browsers apply EXIF orientation to <img> by default
    });
  }

  function toBlob(canvas, type, quality) {
    return new Promise(function (resolve) {
      if (!canvas.toBlob) { resolve(null); return; }
      canvas.toBlob(function (blob) { resolve(blob); }, type, quality);
    });
  }

  function encode(canvas, quality) {
    return toBlob(canvas, "image/webp", quality).then(function (blob) {
      if (blob && blob.type === "image/webp") return blob;
      return toBlob(canvas, "image/jpeg", quality); // older Safari can't make WebP
    });
  }

  function draw(src, w, h, edge) {
    var scale = Math.min(1, edge / Math.max(w, h));
    var canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function preparePhoto(file) {
    if (file.type && file.type.indexOf("image/") !== 0) {
      return Promise.reject(new Error("That file isn't a photo."));
    }
    return decode(file).then(function (bitmap) {
      var src = bitmap.source || bitmap;
      var w = bitmap.width;
      var h = bitmap.height;
      var attempts = [[MAX_EDGE, 0.82], [MAX_EDGE, 0.7], [1280, 0.7], [1024, 0.65]];
      function release() {
        if (bitmap.close) bitmap.close();
        if (bitmap.cleanup) bitmap.cleanup();
      }
      function attempt(i) {
        var canvas = draw(src, w, h, attempts[i][0]);
        return encode(canvas, attempts[i][1]).then(function (blob) {
          canvas.width = 0;
          canvas.height = 0;
          if (!blob) throw new Error("This browser couldn't resize the photo.");
          if (blob.size > MAX_BYTES && i + 1 < attempts.length) return attempt(i + 1);
          if (blob.size > MAX_BYTES) throw new Error("The photo is still too large after resizing.");
          return blob;
        });
      }
      return attempt(0).then(
        function (blob) {
          release();
          return blobToBase64(blob).then(function (data) {
            return { mime: blob.type === "image/webp" ? "image/webp" : "image/jpeg", data: data };
          });
        },
        function (error) { release(); throw error; }
      );
    });
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var s = String(reader.result || "");
        resolve(s.slice(s.indexOf(",") + 1));
      };
      reader.onerror = function () { reject(new Error("Couldn't read the resized photo.")); };
      reader.readAsDataURL(blob);
    });
  }

  /* ---------- toolbar ---------- */

  el.add.addEventListener("click", function () {
    var local = readLocal(null);
    openEditor(null, false);
    if (local && hasContent(local.fields)) {
      el.restoreText.textContent = "This phone has an unsaved new guide from " + formatDate(local.savedAt, true) + ".";
      el.restore.hidden = false;
    }
  });
  el.refresh.addEventListener("click", function () {
    setStatus("Refreshing…");
    loadPosts();
  });
})();
