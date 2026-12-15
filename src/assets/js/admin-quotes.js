/* FastFixIt Electronics — admin "Quotes" tab.
   Written quotes the customer approves or declines from a private link.
   Shares the admin token with admin.js through sessionStorage ("ffi-admin-token");
   admin-sale.js runs the tabs, this file watches its own panel.
   Everything from the API is rendered with textContent. */
(function () {
  "use strict";

  var config = window.FFI_CONFIG || {};
  var TOKEN_KEY = "ffi-admin-token";
  var SEEN_KEY = "ffi-quotes-seen";
  var MAX_ITEMS = 30;

  var apiBase = String(config.apiBase || "").trim();
  if (!apiBase && config.formEndpoint) {
    try { apiBase = new URL(config.formEndpoint).origin; } catch (e) { apiBase = ""; }
  }
  apiBase = apiBase.replace(/\/+$/, "");

  var STATUS_LABELS = { draft: "Draft", sent: "Sent", approved: "Approved", declined: "Declined", expired: "Expired" };
  var KINDS = [["labor", "Labor"], ["part", "Part"], ["other", "Other"]];

  function $(sel, root) { return (root || document).querySelector(sel); }

  var panel = $("[data-panel=quotes]");
  if (!panel) return;
  var tokenForm = $("[data-token-form]");
  var alertBox = $("[data-admin-alert]");
  var signoutButton = $("[data-admin-signout]");

  var el = {
    count: $("[data-q-count]"),
    status: $("[data-q-status]"),
    toolbar: $("[data-q-toolbar]"),
    add: $("[data-q-new]"),
    refresh: $("[data-q-refresh]"),
    form: $("[data-q-form]"),
    formTitle: $("[data-q-form-title]"),
    badge: $("[data-q-form-badge]"),
    answer: $("[data-q-answer]"),
    answerTitle: $("[data-q-answer-title]"),
    answerNote: $("[data-q-answer-note]"),
    answerActions: $("[data-q-answer-actions]"),
    fields: $("[data-q-fields]"),
    items: $("[data-q-items]"),
    addItem: $("[data-q-additem]"),
    quick: $("[data-q-quick]"),
    totals: $("[data-q-totals]"),
    formErr: $("[data-q-formerr]"),
    sendNote: $("[data-q-sendnote]"),
    btns: $("[data-q-btns]"),
    empty: $("[data-q-empty]"),
    list: $("[data-q-list]")
  };
  var F = el.form.elements;

  var state = {
    quotes: [],
    loaded: false,
    loading: false,
    editing: null,   // saved quote being edited (null = new)
    busy: false,
    priceList: [],   // [{ group, label, price, partsExtra }]
    prices: null
  };

  /* ---------- helpers ---------- */

  function node(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function button(text, className, onClick) {
    var b = node("button", className || "btn btn-line btn--sm", text);
    b.type = "button";
    if (onClick) b.addEventListener("click", onClick);
    return b;
  }

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }

  function money(n) {
    var v = Number(n) || 0;
    return v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }

  function formatDate(value) {
    if (!value) return "";
    try {
      return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(value));
    } catch (e) { return String(value); }
  }

  function phoneDigits(p) { return String(p || "").replace(/[^\d+]/g, ""); }

  function setStatus(message, kind) {
    el.status.textContent = message || "";
    el.status.className = "sale-status" + (message ? (kind === "error" ? " alert" : " note") : "");
  }

  function setFormError(message) {
    el.formErr.textContent = message || "";
    el.formErr.hidden = !message;
    if (message) el.formErr.scrollIntoView({ block: "nearest" });
  }

  function badge(status) {
    var b = node("span", "q-badge", STATUS_LABELS[status] || status || "");
    b.setAttribute("data-status", status || "draft");
    return b;
  }

  function computeTotals(items, taxRate, shipping) {
    var subtotal = 0;
    items.forEach(function (it) { subtotal += (Number(it.qty) || 0) * (Number(it.price) || 0); });
    var taxCents = Math.round(subtotal * (Number(taxRate) || 0));
    var ship = Number(shipping) || 0;
    return { subtotal: subtotal, tax: taxCents / 100, shipping: ship, total: Math.round((subtotal + ship) * 100 + taxCents) / 100 };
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
              msg = response.status === 404 ? "That quote no longer exists. Tap Refresh." :
                response.status === 429 ? "Too many requests. Wait a minute and try again." :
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
        throw new Error("Can't reach the server. Check your connection and try again.");
      }
    );
  }

  function onAuthFailed() {
    state.loaded = false;
    if (signoutButton) signoutButton.click();
    if (alertBox) {
      alertBox.textContent = "Token rejected — paste it again.";
      alertBox.hidden = false;
      alertBox.focus();
    }
  }

  /* ---------- price list (quick add) ---------- */

  function buildPriceList(prices) {
    var data = window.FFI_DATA || {};
    var faults = (prices && prices.faults) || {};
    var addons = (prices && prices.addons) || {};
    var list = [];
    function pick(def, over) {
      var from = def.from == null ? null : def.from;
      var partsExtra = !!def.partsExtra;
      if (over && typeof over === "object") {
        if ("from" in over) from = over.from;
        if ("partsExtra" in over) partsExtra = !!over.partsExtra;
      }
      return { from: from, partsExtra: partsExtra };
    }
    (data.devices || []).forEach(function (device) {
      (device.faults || []).forEach(function (fault) {
        if (fault.id === "other") return;
        var p = pick(fault, faults[device.id + ":" + fault.id]);
        list.push({ group: device.label, label: device.label + " – " + fault.label, price: p.from, partsExtra: p.partsExtra });
      });
    });
    (Array.isArray(data.addons) ? data.addons : []).forEach(function (addon) {
      var p = pick(addon, addons[addon.id]);
      list.push({ group: "Add-ons", label: addon.label, price: p.from, partsExtra: p.partsExtra });
    });
    state.priceList = list;
    renderQuick();
  }

  function renderQuick() {
    var select = el.quick;
    while (select.options.length > 1) select.remove(1);
    Array.prototype.slice.call(select.querySelectorAll("optgroup")).forEach(function (g) { g.remove(); });
    var groups = {};
    state.priceList.forEach(function (entry, index) {
      if (!groups[entry.group]) {
        groups[entry.group] = document.createElement("optgroup");
        groups[entry.group].label = entry.group;
        select.appendChild(groups[entry.group]);
      }
      var label = entry.label + " — " + (entry.price == null ? "quoted" : "$" + entry.price + (entry.partsExtra ? " + parts" : ""));
      var opt = node("option", "", label);
      opt.value = String(index);
      groups[entry.group].appendChild(opt);
    });
  }

  function loadPrices() {
    return api("GET", "/admin/prices")
      .then(function (result) { state.prices = result.prices; buildPriceList(result.prices); })
      .catch(function () { buildPriceList(null); });
  }

  window.addEventListener("ffi:prices-saved", function (event) {
    state.prices = event.detail || null;
    buildPriceList(state.prices);
  });

  /* ---------- panel + sign-in following ---------- */

  function signedIn() { return Boolean(tokenForm && tokenForm.hidden && getToken()); }

  function onPanelChange() {
    if (!panel.hidden && signedIn()) {
      if (!state.loaded && !state.loading) load();
      else markSeen();
    }
  }

  var wasSignedIn = false;
  function onGateChange() {
    var now = signedIn();
    if (now === wasSignedIn) return;
    wasSignedIn = now;
    if (now) {
      load(); // fills the "new answers" count
    } else {
      state.loaded = false;
      state.quotes = [];
      closeForm();
      el.list.textContent = "";
      el.count.hidden = true;
      setStatus("");
    }
  }

  if (window.MutationObserver) {
    new MutationObserver(onPanelChange).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    if (tokenForm) new MutationObserver(onGateChange).observe(tokenForm, { attributes: true, attributeFilter: ["hidden"] });
  }
  onGateChange();

  /* ---------- load + list ---------- */

  function load() {
    if (!getToken()) return Promise.resolve();
    state.loading = true;
    if (!state.loaded) setStatus("Loading…");
    var p = state.priceList.length ? Promise.resolve() : loadPrices();
    return Promise.all([api("GET", "/admin/quotes"), p])
      .then(function (res) {
        state.quotes = res[0].quotes || [];
        state.loaded = true;
        setStatus("");
        renderList();
        if (!panel.hidden) markSeen();
      })
      .catch(function (error) {
        if (!error.auth) setStatus(error.message, "error");
      })
      .then(function () { state.loading = false; });
  }

  function lastSeen() {
    try { return localStorage.getItem(SEEN_KEY) || ""; } catch (e) { return ""; }
  }

  function renderCount() {
    var seen = lastSeen();
    var fresh = state.quotes.filter(function (q) { return q.respondedAt && (!seen || q.respondedAt > seen); }).length;
    el.count.textContent = String(fresh);
    el.count.hidden = fresh === 0;
    el.count.setAttribute("aria-label", fresh + " new " + (fresh === 1 ? "answer" : "answers"));
  }

  function markSeen() {
    renderCount();
    var newest = "";
    state.quotes.forEach(function (q) { if (q.respondedAt && q.respondedAt > newest) newest = q.respondedAt; });
    if (newest) { try { localStorage.setItem(SEEN_KEY, newest); } catch (e) { /* ignore */ } }
    // Keep the badge visible while the owner is looking; it clears next time.
  }

  function renderList() {
    renderCount();
    el.list.textContent = "";
    el.empty.hidden = !state.loaded || state.quotes.length !== 0 || !el.form.hidden;
    var seen = lastSeen();
    state.quotes.forEach(function (q) {
      var card = node("article", "sale-item q-item-card");
      card.setAttribute("data-status", q.status);
      var head = node("div", "q-card__head");
      head.appendChild(node("strong", "q-card__num", q.number));
      head.appendChild(badge(q.status));
      if (q.respondedAt && (!seen || q.respondedAt > seen)) head.appendChild(node("span", "q-new", "New answer"));
      card.appendChild(head);
      card.appendChild(node("p", "sale-item__meta", [q.customerName, q.device].filter(Boolean).join(" · ")));
      var when = q.respondedAt ? "Answered " + formatDate(q.respondedAt) : q.sentAt ? "Sent " + formatDate(q.sentAt) : "Created " + formatDate(q.createdAt);
      card.appendChild(node("p", "sale-item__sub", "$" + money(q.total) + " · " + when));
      if (q.customerNote) card.appendChild(node("p", "q-card__note", "“" + q.customerNote + "”"));
      var actions = node("div", "sale-item__actions");
      var open = button(q.status === "approved" || q.status === "declined" ? "View" : "Open", "btn btn-line btn--sm", function () { openForm(q); });
      open.setAttribute("aria-label", "Open quote " + q.number + " for " + (q.customerName || "customer"));
      actions.appendChild(open);
      card.appendChild(actions);
      el.list.appendChild(card);
    });
  }

  /* ---------- line items ---------- */

  function addItemRow(item, focus) {
    if (el.items.children.length >= MAX_ITEMS) {
      setFormError("A quote can have up to " + MAX_ITEMS + " lines.");
      return null;
    }
    var row = node("div", "q-line");
    var idBase = "q-line-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

    var desc = node("div", "field q-line__desc");
    var dl = node("label", "", "Description");
    dl.htmlFor = idBase + "-d";
    var di = node("input");
    di.type = "text"; di.id = idBase + "-d"; di.maxLength = 200; di.autocomplete = "off";
    di.setAttribute("data-k", "label");
    di.value = item && item.label ? item.label : "";
    desc.appendChild(dl); desc.appendChild(di);
    row.appendChild(desc);

    var sub = node("div", "q-line__row");
    function field(label, cls, input) {
      var f = node("div", "field " + cls);
      var l = node("label", "", label);
      l.htmlFor = input.id;
      f.appendChild(l); f.appendChild(input);
      sub.appendChild(f);
    }
    var ks = node("select");
    ks.id = idBase + "-k"; ks.setAttribute("data-k", "kind");
    KINDS.forEach(function (k) { var o = node("option", "", k[1]); o.value = k[0]; ks.appendChild(o); });
    ks.value = item && item.kind ? item.kind : "labor";
    field("Type", "q-line__kind", ks);

    var qi = node("input");
    qi.type = "text"; qi.id = idBase + "-q"; qi.inputMode = "numeric"; qi.autocomplete = "off"; qi.setAttribute("data-k", "qty");
    qi.value = item && item.qty ? String(item.qty) : "1";
    field("Qty", "q-line__qty", qi);

    var pi = node("input");
    pi.type = "text"; pi.id = idBase + "-p"; pi.inputMode = "numeric"; pi.autocomplete = "off"; pi.setAttribute("data-k", "price");
    pi.placeholder = "0";
    pi.value = item && item.price != null && item.price !== "" ? String(item.price) : "";
    field("Price $", "q-line__price", pi);

    var rm = button("Remove", "btn btn-line btn--sm q-line__rm", function () {
      row.remove();
      renumber();
      renderTotals();
    });
    sub.appendChild(rm);
    row.appendChild(sub);
    el.items.appendChild(row);
    renumber();
    if (focus) (focus === "price" ? pi : di).focus();
    return row;
  }

  function renumber() {
    Array.prototype.forEach.call(el.items.children, function (row, i) {
      var rm = row.querySelector(".q-line__rm");
      if (rm) rm.setAttribute("aria-label", "Remove line " + (i + 1));
      row.setAttribute("aria-label", "Line " + (i + 1));
      row.setAttribute("role", "group");
    });
  }

  function readItems(strict) {
    var items = [];
    var error = "";
    Array.prototype.forEach.call(el.items.children, function (row, i) {
      var label = row.querySelector("[data-k=label]").value.trim();
      var kind = row.querySelector("[data-k=kind]").value;
      var qtyRaw = row.querySelector("[data-k=qty]").value.trim();
      var priceRaw = row.querySelector("[data-k=price]").value.trim().replace(/^\$/, "");
      if (!label && !priceRaw) return; // blank row: ignored
      var qty = qtyRaw === "" ? 1 : Number(qtyRaw);
      var price = priceRaw === "" ? NaN : Number(priceRaw);
      if (strict && !error) {
        if (!label) error = "Line " + (i + 1) + " needs a description.";
        else if (!/^\d+$/.test(String(qtyRaw || "1")) || qty < 1 || qty > 99) error = "Line " + (i + 1) + ": quantity must be a whole number from 1 to 99.";
        else if (!/^\d+$/.test(priceRaw)) error = "Line " + (i + 1) + ": price must be a whole dollar amount (0 is fine).";
      }
      items.push({ label: label, kind: kind, qty: isFinite(qty) ? qty : 0, price: isFinite(price) ? price : 0 });
    });
    return { items: items, error: error };
  }

  function renderTotals() {
    var items = readItems(false).items;
    var t = computeTotals(items, F.taxRate.value, F.shipping.value);
    el.totals.textContent = "";
    function row(label, value, cls) {
      var wrap = node("div", "q-totals__row" + (cls ? " " + cls : ""));
      wrap.appendChild(node("dt", "", label));
      wrap.appendChild(node("dd", "", value));
      el.totals.appendChild(wrap);
    }
    row("Subtotal", "$" + money(t.subtotal));
    if (Number(F.taxRate.value)) row("Tax (" + Number(F.taxRate.value) + "%)", "$" + money(t.tax));
    if (t.shipping) row("Return shipping", "$" + money(t.shipping));
    row("Total", "$" + money(t.total), "q-totals__total");
  }

  el.form.addEventListener("input", function () { renderTotals(); });
  el.form.addEventListener("change", function (event) { if (event.target.tagName === "SELECT") renderTotals(); });
  el.addItem.addEventListener("click", function () { addItemRow(null, true); });
  el.quick.addEventListener("change", function () {
    var entry = state.priceList[Number(el.quick.value)];
    el.quick.value = "";
    if (!entry) return;
    // Reuse an empty row if there is one.
    var rows = Array.prototype.slice.call(el.items.children);
    var empty = rows.filter(function (r) { return !r.querySelector("[data-k=label]").value.trim() && !r.querySelector("[data-k=price]").value.trim(); })[0];
    if (empty) empty.remove();
    var row = addItemRow({ label: entry.label, kind: "labor", qty: 1, price: entry.price == null ? "" : entry.price }, entry.price == null ? "price" : false);
    if (row && entry.partsExtra) addItemRow({ label: "Parts", kind: "part", qty: 1, price: "" }, "price");
    renderTotals();
  });

  /* ---------- editor ---------- */

  function isLocked(q) { return Boolean(q && (q.status === "approved" || q.status === "declined")); }

  function openForm(q) {
    state.editing = q || null;
    setFormError("");
    el.sendNote.hidden = true;
    el.formTitle.textContent = q ? "Quote " + q.number : "New quote";
    el.badge.hidden = !q;
    if (q) { el.badge.textContent = STATUS_LABELS[q.status] || q.status; el.badge.setAttribute("data-status", q.status); }
    F.customerName.value = q ? q.customerName || "" : "";
    F.customerPhone.value = q ? q.customerPhone || "" : "";
    F.customerEmail.value = q ? q.customerEmail || "" : "";
    F.device.value = q ? q.device || "" : "";
    F.serial.value = q ? q.serial || "" : "";
    F.findings.value = q ? q.findings || "" : "";
    F.taxRate.value = q ? String(q.taxRate || 0) : "0";
    F.shipping.value = q ? String(q.shipping || 0) : "0";
    F.validDays.value = q ? String(q.validDays || 14) : "14";
    F.warrantyDays.value = q && q.warrantyDays != null ? String(q.warrantyDays) : "90";
    F.turnaround.value = q ? q.turnaround || "" : "2–5 business days";
    F.notes.value = q ? q.notes || "" : "";
    el.items.textContent = "";
    if (q && q.items && q.items.length) q.items.forEach(function (it) { addItemRow(it, false); });
    else addItemRow(null, false);

    var locked = isLocked(q);
    Array.prototype.forEach.call(el.fields.querySelectorAll("input, select, textarea, button"), function (c) { c.disabled = locked; });
    el.fields.classList.toggle("is-locked", locked);
    renderAnswer(q);
    renderButtons();
    renderTotals();

    el.form.hidden = false;
    el.toolbar.hidden = true;
    el.list.hidden = true;
    el.empty.hidden = true;
    setStatus("");
    window.scrollTo(0, el.form.getBoundingClientRect().top + window.pageYOffset - 16);
    el.formTitle.focus({ preventScroll: true });
  }

  function closeForm() {
    state.editing = null;
    el.form.hidden = true;
    el.toolbar.hidden = false;
    el.list.hidden = false;
    if (state.loaded) renderList();
  }

  function replyText(q) {
    var first = String(q.customerName || "").split(/\s+/)[0] || "there";
    return q.status === "approved"
      ? "Hi " + first + ", thanks for approving quote " + q.number + ". I'll text you when it's ready to drop off."
      : "Hi " + first + ", I saw you declined quote " + q.number + ". No problem — let me know if you have questions.";
  }

  function renderAnswer(q) {
    el.answer.hidden = !isLocked(q);
    el.answerActions.textContent = "";
    if (!isLocked(q)) return;
    el.answer.setAttribute("data-status", q.status);
    el.answerTitle.textContent = (q.status === "approved" ? "Approved" : "Declined") + " by the customer" + (q.respondedAt ? " on " + formatDate(q.respondedAt) : "") + ".";
    el.answerNote.hidden = !q.customerNote;
    el.answerNote.textContent = q.customerNote ? "Their note: “" + q.customerNote + "”" : "";
    var phone = phoneDigits(q.customerPhone);
    if (phone) {
      var sms = node("a", "btn btn--sm", "Text " + (String(q.customerName || "").split(/\s+/)[0] || "customer"));
      sms.href = "sms:" + phone + "?&body=" + encodeURIComponent(replyText(q));
      el.answerActions.appendChild(sms);
    }
    if (q.customerEmail) {
      var mail = node("a", "btn btn-line btn--sm", "Email");
      mail.href = "mailto:" + encodeURIComponent(q.customerEmail).replace(/%40/g, "@") +
        "?subject=" + encodeURIComponent("Your repair quote " + q.number) + "&body=" + encodeURIComponent(replyText(q));
      el.answerActions.appendChild(mail);
    }
    el.answer.hidden = false;
  }

  function renderButtons() {
    var q = state.editing;
    el.btns.textContent = "";
    var locked = isLocked(q);
    if (!locked) {
      el.btns.appendChild(button(q && q.status !== "draft" ? "Save changes" : "Save draft", "btn", function () { save(false); }));
      el.btns.appendChild(button("Send by text", "btn btn-line", function () { send("text"); }));
      el.btns.appendChild(button("Send by email", "btn btn-line", function () { send("email"); }));
    }
    if (q) el.btns.appendChild(button("Copy link", "btn btn-line", copyLink));
    if (q) el.btns.appendChild(button("Duplicate", "btn btn-line", duplicate));
    var close = button("Close", "btn btn-line", closeForm);
    el.btns.appendChild(close);
    if (q) {
      var del = button("Delete", "btn btn-line sale-danger", function () { confirmDelete(q, del); });
      el.btns.appendChild(del);
    }
  }

  function collect() {
    var r = readItems(true);
    if (!F.customerName.value.trim()) return { error: "Add the customer's name.", focus: F.customerName };
    if (r.error) return { error: r.error };
    var tax = F.taxRate.value.trim().replace(/%$/, "") || "0";
    if (!/^\d+(\.\d+)?$/.test(tax) || Number(tax) > 15) return { error: "Tax must be a number from 0 to 15.", focus: F.taxRate };
    var ship = F.shipping.value.trim().replace(/^\$/, "") || "0";
    if (!/^\d+$/.test(ship)) return { error: "Return shipping must be a whole dollar amount.", focus: F.shipping };
    var valid = F.validDays.value.trim() || "14";
    if (!/^\d+$/.test(valid) || Number(valid) < 1 || Number(valid) > 90) return { error: "Valid days must be from 1 to 90.", focus: F.validDays };
    var warranty = F.warrantyDays.value.trim() || "0";
    if (!/^\d+$/.test(warranty) || Number(warranty) > 365) return { error: "Warranty must be from 0 to 365 days.", focus: F.warrantyDays };
    var email = F.customerEmail.value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email doesn't look right.", focus: F.customerEmail };
    return {
      values: {
        customerName: F.customerName.value.trim(),
        customerPhone: F.customerPhone.value.trim(),
        customerEmail: email,
        device: F.device.value.trim(),
        serial: F.serial.value.trim(),
        findings: F.findings.value,
        items: r.items,
        taxRate: Number(tax),
        shipping: Number(ship),
        validDays: Number(valid),
        warrantyDays: Number(warranty),
        turnaround: F.turnaround.value.trim(),
        notes: F.notes.value
      }
    };
  }

  function setBusy(on, label) {
    state.busy = on;
    Array.prototype.forEach.call(el.btns.querySelectorAll("button"), function (b) { b.disabled = on; });
    if (on && label) {
      setFormError("");
      setFormNote(label);
    }
    if (!on) setFormNote("");
  }

  function storeQuote(q) {
    var found = false;
    state.quotes = state.quotes.map(function (x) { if (x.id === q.id) { found = true; return q; } return x; });
    if (!found) state.quotes.unshift(q);
    state.editing = q;
  }

  // Saves the form (create or update). Resolves with the saved quote.
  function save(quiet, extra) {
    if (state.busy) return Promise.reject(new Error("busy"));
    var c = collect();
    if (c.error) {
      setFormError(c.error);
      if (c.focus) c.focus.focus();
      return Promise.reject(new Error("invalid"));
    }
    var body = c.values;
    if (extra) Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
    var q = state.editing;
    setBusy(true, "Saving…");
    var req = q ? api("PATCH", "/admin/quotes/" + encodeURIComponent(q.id), body)
      : api("POST", "/admin/quotes", body).then(function (res) {
        if (extra && extra.status) {
          storeQuote(res.quote);
          return api("PATCH", "/admin/quotes/" + encodeURIComponent(res.quote.id), { status: extra.status });
        }
        return res;
      });
    return req.then(function (res) {
      storeQuote(res.quote);
      setBusy(false);
      openForm(res.quote);
      if (!quiet) setFormNote("Saved " + res.quote.number + ".");
      return res.quote;
    }).catch(function (error) {
      setBusy(false);
      if (!error.auth) setFormError("Couldn't save: " + error.message);
      throw error;
    });
  }

  function setFormNote(text) {
    el.sendNote.textContent = text;
    el.sendNote.hidden = !text;
  }

  function messageFor(q) {
    var first = String(q.customerName || "").trim() || "there";
    return "Hi " + first + ", here's your repair quote from FastFixIt: " + q.link + " — tap Approve or Decline. Total $" + money(q.total) + ".";
  }

  function smsHref(q) {
    return "sms:" + phoneDigits(q.customerPhone) + "?&body=" + encodeURIComponent(messageFor(q));
  }

  function mailHref(q) {
    return "mailto:" + encodeURIComponent(q.customerEmail).replace(/%40/g, "@") +
      "?subject=" + encodeURIComponent("Your repair quote " + q.number) + "&body=" + encodeURIComponent(messageFor(q));
  }

  function send(how) {
    if (how === "text" && phoneDigits(F.customerPhone.value).replace(/\D/g, "").length < 7) {
      setFormError("Add the customer's phone number to send by text.");
      F.customerPhone.focus();
      return;
    }
    if (how === "email" && !F.customerEmail.value.trim()) {
      setFormError("Add the customer's email to send by email.");
      F.customerEmail.focus();
      return;
    }
    if (!readItems(false).items.length) {
      setFormError("Add at least one line item before sending.");
      return;
    }
    save(true, { status: "sent" }).then(function (q) {
      var href = how === "text" ? smsHref(q) : mailHref(q);
      // A visible link too, in case the phone blocks the automatic hand-off.
      el.sendNote.textContent = "";
      el.sendNote.appendChild(document.createTextNode("Marked as sent. "));
      var a = node("a", "", how === "text" ? "Open Messages again" : "Open email again");
      a.href = href;
      a.setAttribute("data-q-sendlink", how);
      el.sendNote.appendChild(a);
      el.sendNote.hidden = false;
      handOff(href);
    }).catch(function () { /* error shown already */ });
  }

  // Opens Messages / the mail app with the text filled in.
  function handOff(href) {
    var a = node("a");
    a.href = href;
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function copyLink() {
    var q = state.editing;
    if (!q) return;
    var p = q.status === "draft" && !isLocked(q) ? save(true, { status: "sent" }) : Promise.resolve(q);
    p.then(function (saved) {
      var done = function (ok) {
        setFormNote(ok ? "Link copied" + (q.status === "draft" ? " and the quote is marked as sent" : "") + "." : "Copy this link: " + saved.link);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(saved.link).then(function () { done(true); }, function () { done(false); });
      } else done(false);
    }).catch(function () { /* shown already */ });
  }

  function duplicate() {
    var q = state.editing;
    if (!q || state.busy) return;
    setBusy(true, "Duplicating…");
    api("POST", "/admin/quotes/" + encodeURIComponent(q.id) + "/duplicate")
      .then(function (res) {
        setBusy(false);
        storeQuote(res.quote);
        openForm(res.quote);
        setFormNote("Copied to a new draft, " + res.quote.number + ".");
      })
      .catch(function (error) {
        setBusy(false);
        if (!error.auth) setFormError("Couldn't duplicate: " + error.message);
      });
  }

  function confirmDelete(q, del) {
    el.btns.hidden = true;
    var box = node("div", "sale-confirm");
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-label", "Confirm delete");
    var p = node("p", "", "Delete quote " + q.number + " for " + (q.customerName || "this customer") + "? The customer's link stops working. This can't be undone.");
    p.tabIndex = -1;
    box.appendChild(p);
    var row = node("div", "sale-item__actions");
    var yes = button("Yes, delete", "btn btn--sm sale-danger-solid");
    var no = button("Keep it", "btn btn-line btn--sm", function () {
      box.remove();
      el.btns.hidden = false;
      del.focus();
    });
    yes.addEventListener("click", function () {
      yes.disabled = true; no.disabled = true; yes.textContent = "Deleting…";
      api("DELETE", "/admin/quotes/" + encodeURIComponent(q.id))
        .then(function () {
          box.remove();
          el.btns.hidden = false;
          state.quotes = state.quotes.filter(function (x) { return x.id !== q.id; });
          closeForm();
          setStatus("Deleted " + q.number + ".");
        })
        .catch(function (error) {
          yes.disabled = false; no.disabled = false; yes.textContent = "Yes, delete";
          if (!error.auth) setFormError("Couldn't delete: " + error.message);
        });
    });
    row.appendChild(yes);
    row.appendChild(no);
    box.appendChild(row);
    el.btns.parentNode.insertBefore(box, el.btns.nextSibling);
    p.focus();
  }

  el.form.addEventListener("submit", function (event) { event.preventDefault(); save(false).catch(function () {}); });
  el.add.addEventListener("click", function () { openForm(null); });
  el.refresh.addEventListener("click", function () {
    setStatus("Refreshing…");
    state.loaded = false;
    load();
  });
})();
