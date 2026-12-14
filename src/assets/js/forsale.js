/* FastFixIt Electronics: for-sale listings.
   Loads GET {apiBase}/inventory and renders cards, a detail dialog and a
   hold-request dialog. Everything from the API is written with textContent
   or attributes, never as HTML.

   Highlighting: every page shows every listing. Put data-highlight on the
   [data-sale-grid] element to pull matching items into a first group:
     data-highlight="ps5"  items whose title or platform contains "PS5" or
                           "PlayStation 5" (case-insensitive; spaces and dashes
                           are ignored, so "PS-5" and "Playstation5" match too).
   Group text comes from the page, so the copy stays in the template:
     data-highlight-label  heading over the matching group
     data-other-label      heading over everything else
     data-highlight-none   one-line note shown when nothing matches
   Without data-highlight the cards render as one plain grid. */
(function () {
  "use strict";

  var grid = document.querySelector("[data-sale-grid]");
  if (!grid) return;

  var config = window.FFI_CONFIG || {};
  var apiBase = String(config.apiBase || "").trim().replace(/\/+$/, "");
  var phoneText = String(config.phone || "");
  var phoneDigits = phoneText.replace(/\D/g, "").slice(-10);
  var phoneE164 = phoneDigits ? "+1" + phoneDigits : "";
  var siteUrl = String(config.siteUrl || "").replace(/\/+$/, "");

  var skeleton = document.querySelector("[data-sale-skeleton]");
  var emptyBox = document.querySelector("[data-sale-empty]");
  var errorBox = document.querySelector("[data-sale-error]");
  var statusLine = document.querySelector("[data-sale-status]");
  var retryBtn = document.querySelector("[data-sale-retry]");

  var detail = document.querySelector("[data-detail]");
  var hold = document.querySelector("[data-hold]");

  var items = [];
  var byId = {};

  /* ------------------------------------------------------------ helpers */
  function norm(s) { return String(s || "").toLowerCase().replace(/[\s\-_]+/g, ""); }

  var MATCHERS = {
    ps5: function (item) {
      var hay = norm(item.title) + " " + norm(item.platform);
      return hay.indexOf("ps5") !== -1 || hay.indexOf("playstation5") !== -1;
    }
  };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function money(n) {
    var v = Number(n);
    if (!isFinite(v)) return "";
    return "$" + v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }

  function warrantyText(days) {
    var d = Math.floor(Number(days) || 0);
    return d > 0 ? d + "-day warranty" : "No warranty";
  }

  function safeUrl(u) {
    try {
      var url = new URL(String(u), apiBase || window.location.href);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (e) {
      return "";
    }
  }

  function photosOf(item) {
    return (Array.isArray(item.photos) ? item.photos : []).map(safeUrl).filter(Boolean);
  }

  function smsHref(item) {
    var body = "Hi, is the " + item.title + " (" + money(item.price) + ") still available?";
    return "sms:" + phoneE164 + "?&body=" + encodeURIComponent(body);
  }

  function statusLabel(item) {
    if (item.status === "sold") return "Sold";
    if (item.status === "hold") return "On hold";
    return "";
  }

  function setStatus(text) { if (statusLine) statusLine.textContent = text; }

  function show(which) {
    if (skeleton) skeleton.hidden = which !== "loading";
    grid.hidden = which !== "grid";
    if (emptyBox) emptyBox.hidden = which !== "empty";
    if (errorBox) errorBox.hidden = which !== "error";
    grid.setAttribute("aria-busy", which === "loading" ? "true" : "false");
  }

  /* ------------------------------------------------------------ cards */
  function metaList(dl, item, withIncludes) {
    while (dl.firstChild) dl.removeChild(dl.firstChild);
    var rows = [];
    if (item.condition) rows.push(["Condition", item.condition]);
    rows.push(["Warranty", warrantyText(item.warrantyDays)]);
    if (withIncludes && item.includes) rows.push(["Includes", item.includes]);
    rows.forEach(function (r) {
      var div = el("div");
      div.appendChild(el("dt", null, r[0]));
      div.appendChild(el("dd", null, r[1]));
      dl.appendChild(div);
    });
  }

  function actionButtons(box, item) {
    while (box.firstChild) box.removeChild(box.firstChild);
    if (item.status === "sold") return;
    if (phoneE164) {
      var a = el("a", "btn btn-sm", "Text about this");
      a.href = smsHref(item);
      box.appendChild(a);
    }
    if (item.status === "available") {
      var b = el("button", "btn btn-sm btn-line", "Ask me to hold it");
      b.type = "button";
      b.addEventListener("click", function () { openHold(item, b); });
      box.appendChild(b);
    } else if (item.status === "hold") {
      box.appendChild(el("p", "sale-hold-note", "Someone asked me to hold this one. Text me to be next in line."));
    }
  }

  function card(item) {
    var art = el("article", "sale-card" + (item.status === "sold" ? " is-sold" : ""));
    art.setAttribute("data-id", item.id);
    var photos = photosOf(item);

    var photoBtn = el("button", "sale-photo");
    photoBtn.type = "button";
    photoBtn.tabIndex = -1;
    photoBtn.setAttribute("aria-hidden", "true");
    if (photos[0]) {
      var img = el("img");
      img.src = photos[0];
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      img.width = 800;
      img.height = 600;
      photoBtn.appendChild(img);
    } else {
      photoBtn.appendChild(el("span", "sale-nophoto", "No photo yet"));
    }
    var label = statusLabel(item);
    if (label) photoBtn.appendChild(el("span", "sale-badge " + (item.status === "sold" ? "sold" : "hold"), label));
    if (photos.length > 1) photoBtn.appendChild(el("span", "sale-count", photos.length + " photos"));
    photoBtn.addEventListener("click", function () { openDetail(item, titleBtn); });
    art.appendChild(photoBtn);

    var body = el("div", "sale-body");
    var h = el("h3", "sale-title");
    var titleBtn = el("button", "sale-open", item.title);
    titleBtn.type = "button";
    titleBtn.addEventListener("click", function () { openDetail(item, titleBtn); });
    h.appendChild(titleBtn);
    body.appendChild(h);

    var price = el("p", "sale-price", money(item.price));
    if (label) price.appendChild(el("span", "sr", " (" + label + ")"));
    body.appendChild(price);

    var dl = el("dl", "sale-meta");
    metaList(dl, item, true);
    body.appendChild(dl);

    var acts = el("div", "sale-acts");
    actionButtons(acts, item);
    body.appendChild(acts);
    art.appendChild(body);
    return art;
  }

  function cardGrid(list) {
    var g = el("div", "sale-grid");
    list.forEach(function (it) { g.appendChild(card(it)); });
    return g;
  }

  function render() {
    while (grid.firstChild) grid.removeChild(grid.firstChild);
    var match = MATCHERS[(grid.getAttribute("data-highlight") || "").toLowerCase()];
    if (!match) { grid.appendChild(cardGrid(items)); return; }

    var top = items.filter(match);
    var rest = items.filter(function (it) { return !match(it); });
    if (top.length) {
      grid.appendChild(el("h2", "sale-group-h", grid.getAttribute("data-highlight-label") || "Featured"));
      grid.appendChild(cardGrid(top));
    } else {
      var note = el("p", "note sale-none");
      note.appendChild(document.createTextNode((grid.getAttribute("data-highlight-none") || "None in stock right now.") + " "));
      if (phoneE164) {
        var a = el("a", null, "Text " + phoneText);
        a.href = "sms:" + phoneE164;
        note.appendChild(a);
      }
      grid.appendChild(note);
    }
    if (rest.length) {
      grid.appendChild(el("h2", "sale-group-h", grid.getAttribute("data-other-label") || "Everything else"));
      grid.appendChild(cardGrid(rest));
    }
    // Same order in the structured data as on screen
    items = top.concat(rest);
  }

  function rerenderCard(item) {
    var old = grid.querySelector('[data-id="' + CSS.escape(item.id) + '"]');
    if (old) old.parentNode.replaceChild(card(item), old);
  }

  /* ------------------------------------------------------------ JSON-LD */
  function injectSchema() {
    var old = document.getElementById("sale-ld");
    if (old) old.parentNode.removeChild(old);
    if (!items.length) return;
    var pageUrl = (siteUrl || window.location.origin) + window.location.pathname;
    var list = items.map(function (it, i) {
      var cond = String(it.condition || "");
      var itemCondition = /refurb/i.test(cond) ? "RefurbishedCondition"
        : /^\s*new\b/i.test(cond) ? "NewCondition" : "UsedCondition";
      var availability = it.status === "sold" ? "SoldOut" : it.status === "hold" ? "Reserved" : "InStock";
      var product = {
        "@type": "Product",
        name: it.title,
        url: pageUrl + "#" + it.id,
        offers: {
          "@type": "Offer",
          price: Number(it.price) || 0,
          priceCurrency: "USD",
          availability: "https://schema.org/" + availability,
          itemCondition: "https://schema.org/" + itemCondition,
          url: pageUrl + "#" + it.id
        }
      };
      if (it.description) product.description = String(it.description).slice(0, 500);
      var ph = photosOf(it);
      if (ph.length) product.image = ph;
      if (it.platform) product.category = it.platform;
      return { "@type": "ListItem", position: i + 1, item: product };
    });
    var s = document.createElement("script");
    s.type = "application/ld+json";
    s.id = "sale-ld";
    s.textContent = JSON.stringify({ "@context": "https://schema.org", "@type": "ItemList", itemListElement: list }).replace(/</g, "\\u003c");
    document.head.appendChild(s);
  }

  /* ------------------------------------------------------------ load */
  function load() {
    show("loading");
    setStatus("Loading listings.");
    if (!apiBase) { fail(); return; }
    var controller = "AbortController" in window ? new AbortController() : null;
    var timer = window.setTimeout(function () { if (controller) controller.abort(); }, 15000);
    fetch(apiBase + "/inventory", { headers: { Accept: "application/json" }, signal: controller ? controller.signal : undefined })
      .then(function (r) { return r.json().catch(function () { return null; }).then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        window.clearTimeout(timer);
        if (!res.ok || !res.body || !res.body.ok || !Array.isArray(res.body.items)) throw new Error("bad response");
        items = res.body.items.filter(function (it) {
          return it && typeof it.id === "string" && it.id && it.title && it.status !== "hidden";
        });
        byId = {};
        items.forEach(function (it) { byId[it.id] = it; });
        if (!items.length) {
          show("empty");
          setStatus("Nothing listed right now.");
          injectSchema();
          return;
        }
        render();
        show("grid");
        var n = items.filter(function (it) { return it.status !== "sold"; }).length;
        setStatus(n === 1 ? "1 listing available or on hold." : n + " listings available or on hold.");
        injectSchema();
        openFromHash();
      })
      .catch(function () {
        window.clearTimeout(timer);
        fail();
      });
  }

  function fail() {
    show("error");
    setStatus("Couldn't load the listings.");
  }

  if (retryBtn) retryBtn.addEventListener("click", load);

  /* ------------------------------------------------------------ dialogs */
  function closeOn(dlg) {
    Array.prototype.forEach.call(dlg.querySelectorAll("[data-close]"), function (b) {
      b.addEventListener("click", function () { dlg.close(); });
    });
    // Click on the backdrop closes
    dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });
  }

  /* Detail view */
  var current = null;
  var returnFocus = null;
  var galTrack = detail && detail.querySelector("[data-gal-track]");
  var galPrev = detail && detail.querySelector("[data-gal-prev]");
  var galNext = detail && detail.querySelector("[data-gal-next]");
  var galCount = detail && detail.querySelector("[data-gal-count]");
  var galIndex = 0;

  function galSlides() { return galTrack ? galTrack.children.length : 0; }

  function galUpdate() {
    var n = galSlides();
    if (galCount) galCount.textContent = n > 1 ? (galIndex + 1) + " / " + n : "";
    if (galPrev) { galPrev.hidden = n < 2; galPrev.disabled = galIndex <= 0; }
    if (galNext) { galNext.hidden = n < 2; galNext.disabled = galIndex >= n - 1; }
  }

  function galGo(i) {
    var n = galSlides();
    if (!n) return;
    galIndex = Math.max(0, Math.min(n - 1, i));
    var slide = galTrack.children[galIndex];
    galTrack.scrollTo({ left: slide.offsetLeft - galTrack.offsetLeft, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    galUpdate();
  }

  if (detail) {
    closeOn(detail);
    galPrev.addEventListener("click", function () { galGo(galIndex - 1); });
    galNext.addEventListener("click", function () { galGo(galIndex + 1); });
    var scrollTimer = null;
    galTrack.addEventListener("scroll", function () {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(function () {
        var w = galTrack.clientWidth || 1;
        galIndex = Math.round(galTrack.scrollLeft / w);
        galUpdate();
      }, 80);
    });
    detail.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { e.preventDefault(); galGo(galIndex - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); galGo(galIndex + 1); }
    });
    detail.addEventListener("close", function () {
      current = null;
      if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
      if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
    });
  }

  function openDetail(item, from) {
    if (!detail) return;
    current = item;
    returnFocus = from || null;
    detail.querySelector("[data-d-title]").textContent = item.title;

    var st = detail.querySelector("[data-d-status]");
    var label = statusLabel(item);
    st.hidden = !label;
    st.className = "sale-status-line" + (item.status === "sold" ? " sold" : "");
    st.textContent = label;

    detail.querySelector("[data-d-price]").textContent = money(item.price);
    metaList(detail.querySelector("[data-d-meta]"), item, true);
    var desc = detail.querySelector("[data-d-desc]");
    desc.textContent = item.description || "";
    desc.hidden = !item.description;
    actionButtons(detail.querySelector("[data-d-actions]"), item);

    while (galTrack.firstChild) galTrack.removeChild(galTrack.firstChild);
    var photos = photosOf(item);
    photos.forEach(function (src, i) {
      var li = el("li");
      var img = el("img");
      img.src = src;
      img.alt = item.title + ", photo " + (i + 1) + " of " + photos.length;
      img.loading = i === 0 ? "eager" : "lazy";
      img.decoding = "async";
      li.appendChild(img);
      galTrack.appendChild(li);
    });
    if (!photos.length) {
      var li0 = el("li", "sale-nophoto-li");
      li0.appendChild(el("span", "sale-nophoto", "No photo yet"));
      galTrack.appendChild(li0);
    }
    galTrack.tabIndex = photos.length > 1 ? 0 : -1;
    galIndex = 0;
    galTrack.scrollLeft = 0;
    galUpdate();

    if (window.location.hash !== "#" + item.id) history.replaceState(null, "", "#" + item.id);
    if (!detail.open) detail.showModal();
    var x = detail.querySelector(".sale-x");
    if (x) x.focus();
  }

  function openFromHash() {
    var id = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    if (!id || !byId[id]) return;
    if (current && current.id === id) return;
    var cardEl = grid.querySelector('[data-id="' + CSS.escape(id) + '"] .sale-open');
    openDetail(byId[id], cardEl);
  }
  window.addEventListener("hashchange", openFromHash);

  /* ------------------------------------------------------------ hold form */
  var form = hold && hold.querySelector("[data-hold-form]");
  var holdItem = null;
  var holdReturn = null;
  var startedAt = Date.now();
  var turnstileBox = hold && hold.querySelector("[data-turnstile]");
  var turnstileId = null;
  var turnstileState = "off"; // off | loading | ready | failed
  var siteKey = String(config.turnstileSiteKey || "").trim();
  var alertBox = form && form.querySelector("[data-hold-alert]");
  var alertText = form && form.querySelector("[data-hold-alert-text]");
  var errorList = form && form.querySelector("[data-hold-errors]");
  var submitBtn = form && form.querySelector("[data-hold-submit]");
  var successBox = hold && hold.querySelector("[data-hold-success]");
  var fallback = phoneText ? " Or text me at " + phoneText + "." : "";

  function initTurnstile() {
    if (turnstileState !== "off" || !turnstileBox || !siteKey || siteKey.indexOf("[") !== -1) return;
    turnstileState = "loading";
    var fail = function (msg) {
      turnstileState = "failed";
      turnstileBox.textContent = msg;
      turnstileBox.classList.add("error");
    };
    var render = function () {
      try {
        turnstileId = window.turnstile.render(turnstileBox, {
          sitekey: siteKey,
          theme: "auto",
          action: "inventory-hold",
          "error-callback": function () { fail("The spam check couldn't start. Refresh the page and try again." + fallback); }
        });
        turnstileState = "ready";
      } catch (e) {
        fail("The spam check couldn't start. Refresh the page and try again." + fallback);
      }
    };
    if (window.turnstile) { render(); return; }
    var script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = function () {
      if (!window.turnstile) { fail("The spam check couldn't load. Refresh the page and try again." + fallback); return; }
      render();
    };
    script.onerror = function () { fail("The spam check couldn't load. Refresh the page and try again." + fallback); };
    document.head.appendChild(script);
  }

  function fieldError(name, msg) {
    var f = form.querySelector('[data-field="' + name + '"]');
    var p = document.getElementById("hold-" + name + "-error");
    var input = document.getElementById("hold-" + name);
    if (f) f.classList.toggle("has-error", !!msg);
    if (p) { p.textContent = msg || ""; p.hidden = !msg; }
    if (input) {
      if (msg) { input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", "hold-" + name + "-error"); }
      else { input.removeAttribute("aria-invalid"); input.removeAttribute("aria-describedby"); }
    }
  }

  function showAlert(text, list) {
    alertText.textContent = text;
    while (errorList.firstChild) errorList.removeChild(errorList.firstChild);
    (list || []).forEach(function (t) { errorList.appendChild(el("li", null, t)); });
    errorList.hidden = !(list && list.length);
    alertBox.hidden = false;
    alertBox.focus();
  }

  function val(name) {
    var n = form.elements[name];
    return n ? String(n.value || "").trim() : "";
  }

  function validate() {
    var errs = {};
    var name = val("name"), phone = val("phone"), email = val("email"), contact = val("contact");
    if (!name) errs.name = "Enter your name.";
    if (phone && phone.replace(/\D/g, "").length < 10) errs.phone = "Enter a 10-digit phone number.";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = "Enter an email like name@example.com.";
    if (!phone && !email) {
      errs.phone = "Enter a phone number or an email so I can reach you.";
    } else if ((contact === "text" || contact === "call") && !phone && !errs.phone) {
      errs.phone = "Enter a phone number, or choose email.";
    } else if (contact === "email" && !email && !errs.email) {
      errs.email = "Enter an email, or choose text or call.";
    }
    ["name", "phone", "email"].forEach(function (k) { fieldError(k, errs[k]); });
    return Object.keys(errs).map(function (k) { return errs[k]; });
  }

  function setBusy(on) {
    submitBtn.disabled = on;
    submitBtn.textContent = on ? "Sending…" : "Send hold request";
  }

  function openHold(item, from) {
    if (!hold || !form) return;
    holdItem = item;
    holdReturn = from || null;
    if (detail && detail.open) { returnFocus = null; detail.close(); }
    hold.querySelector("[data-hold-item]").textContent = item.title + " · " + money(item.price);
    form.hidden = false;
    successBox.hidden = true;
    alertBox.hidden = true;
    ["name", "phone", "email"].forEach(function (k) { fieldError(k, ""); });
    setBusy(false);
    hold.showModal();
    initTurnstile();
    var first = document.getElementById("hold-name");
    if (first) first.focus();
  }

  if (hold) {
    closeOn(hold);
    hold.addEventListener("close", function () {
      if (holdReturn && document.contains(holdReturn)) holdReturn.focus();
      else if (holdItem) {
        var t = grid.querySelector('[data-id="' + CSS.escape(holdItem.id) + '"] .sale-open');
        if (t) t.focus();
      }
    });
  }

  if (form) form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!holdItem) return;
    var errs = validate();
    if (errs.length) { showAlert("Please check these:", errs); return; }

    var token = "";
    if (turnstileState === "failed") {
      showAlert("The spam check couldn't load, so this form can't send right now." + fallback);
      return;
    }
    if (turnstileState === "loading") {
      showAlert("The spam check is still loading. Give it a moment, then send again.");
      return;
    }
    if (turnstileState === "ready" && window.turnstile) {
      token = window.turnstile.getResponse(turnstileId) || "";
      if (!token) { showAlert("Please finish the spam check above the button, then send again."); return; }
    }

    alertBox.hidden = true;
    setBusy(true);
    var item = holdItem;
    var payload = {
      itemId: item.id,
      name: val("name"),
      phone: val("phone"),
      email: val("email"),
      contact: val("contact") || "text",
      message: val("message"),
      website: form.elements.website ? form.elements.website.value : "",
      startedAt: startedAt,
      turnstileToken: token
    };
    var controller = "AbortController" in window ? new AbortController() : null;
    var timer = window.setTimeout(function () { if (controller) controller.abort(); }, 30000);

    fetch(apiBase + "/inventory/hold", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) { return { status: r.status, ok: r.ok, body: j }; });
      })
      .then(function (res) {
        window.clearTimeout(timer);
        setBusy(false);
        if (res.ok && res.body && res.body.ok) {
          hold.querySelector("[data-hold-ref]").textContent = res.body.reference || "—";
          hold.querySelector("[data-hold-success-item]").textContent = item.title;
          form.reset();
          form.hidden = true;
          successBox.hidden = false;
          successBox.focus();
          return;
        }
        if (res.status === 409) {
          showAlert("Someone got there first — this one isn't available anymore.");
          item.status = "hold";
          rerenderCard(item);
          injectSchema();
          return;
        }
        if (res.status === 429) {
          showAlert("Too many requests from this connection. Wait a few minutes and try again." + fallback);
          return;
        }
        showAlert(((res.body && res.body.error) || "That didn't send.") + fallback);
      })
      .catch(function () {
        window.clearTimeout(timer);
        setBusy(false);
        showAlert("Couldn't reach the server, so nothing was sent." + fallback);
      })
      .then(function () {
        if (turnstileState === "ready" && window.turnstile && turnstileId !== null) {
          try { window.turnstile.reset(turnstileId); } catch (e) { /* ignore */ }
        }
      });
  });

  load();
})();
