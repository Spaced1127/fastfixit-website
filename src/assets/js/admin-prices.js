/* FastFixIt Electronics — admin "Prices" tab.
   Edits the price list the site's estimators use. Defaults come from
   assets/js/data.js (window.FFI_DATA); only prices that differ from those
   are saved (PUT /admin/prices). Shares the admin token with admin.js
   through sessionStorage ("ffi-admin-token"). Rendered with textContent. */
(function () {
  "use strict";

  var config = window.FFI_CONFIG || {};
  var TOKEN_KEY = "ffi-admin-token";

  var apiBase = String(config.apiBase || "").trim();
  if (!apiBase && config.formEndpoint) {
    try { apiBase = new URL(config.formEndpoint).origin; } catch (e) { apiBase = ""; }
  }
  apiBase = apiBase.replace(/\/+$/, "");

  function $(sel, root) { return (root || document).querySelector(sel); }

  var panel = $("[data-panel=prices]");
  if (!panel) return;
  var tokenForm = $("[data-token-form]");
  var alertBox = $("[data-admin-alert]");
  var signoutButton = $("[data-admin-signout]");

  var el = {
    status: $("[data-p-status]"),
    form: $("[data-p-form]"),
    groups: $("[data-p-groups]"),
    save: $("[data-p-save]"),
    dirty: $("[data-p-dirty]")
  };

  var state = { rows: [], loaded: false, loading: false, saving: false };

  function node(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }

  function setStatus(message, kind) {
    el.status.textContent = message || "";
    el.status.className = "sale-status" + (message ? (kind === "error" ? " alert" : kind === "ok" ? " note p-ok" : " note") : "");
  }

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
            if (signoutButton) signoutButton.click();
            if (alertBox) { alertBox.textContent = "Token rejected — paste it again."; alertBox.hidden = false; alertBox.focus(); }
            var a = new Error("Token rejected."); a.auth = true; throw a;
          }
          if (!response.ok || !result || !result.ok) {
            throw new Error((result && result.error) || "The server had a problem (error " + response.status + "). Try again.");
          }
          return result;
        });
      },
      function () { throw new Error("Can't reach the server. Check your connection and try again."); }
    );
  }

  /* ---------- rows from data.js ---------- */

  function defaultsList() {
    var data = window.FFI_DATA || {};
    var groups = [];
    (data.devices || []).forEach(function (device) {
      var rows = (device.faults || []).map(function (f) {
        return { map: "faults", key: device.id + ":" + f.id, label: f.label, defFrom: f.from == null ? null : f.from, defParts: !!f.partsExtra };
      });
      if (rows.length) groups.push({ title: device.label, rows: rows });
    });
    if (Array.isArray(data.addons) && data.addons.length) {
      groups.push({
        title: "Add-ons",
        rows: data.addons.map(function (a) {
          return { map: "addons", key: a.id, label: a.label, defFrom: a.from == null ? null : a.from, defParts: !!a.partsExtra, quoted: a.quoted || "" };
        })
      });
    }
    return groups;
  }

  function render(prices) {
    var saved = prices || { faults: {}, addons: {} };
    el.groups.textContent = "";
    state.rows = [];
    var groups = defaultsList();
    if (!groups.length) {
      el.groups.appendChild(node("div", "adm-empty", "No price list found. assets/js/data.js didn't load."));
      return;
    }
    groups.forEach(function (group, gi) {
      var box = node("section", "p-group");
      var h = node("h2", "p-group__title", group.title);
      h.id = "p-group-" + gi;
      box.appendChild(h);
      box.setAttribute("aria-labelledby", h.id);
      group.rows.forEach(function (r, ri) {
        var over = (saved[r.map] || {})[r.key];
        var from = r.defFrom;
        var parts = r.defParts;
        if (over && typeof over === "object") {
          if ("from" in over) from = over.from;
          if ("partsExtra" in over) parts = !!over.partsExtra;
        }
        var row = node("div", "p-row");
        var id = "p-" + gi + "-" + ri;
        var label = node("label", "p-row__label", r.label);
        label.htmlFor = id;
        row.appendChild(label);

        var wrap = node("div", "p-row__controls");
        var money = node("div", "p-money");
        money.appendChild(node("span", "p-money__sign", "$"));
        var input = node("input");
        input.type = "text"; input.id = id; input.inputMode = "numeric"; input.autocomplete = "off";
        input.setAttribute("pattern", "[0-9]*");
        input.placeholder = r.defFrom == null ? "Quoted" : String(r.defFrom);
        input.value = from == null ? "" : String(from);
        var hintId = id + "-hint";
        input.setAttribute("aria-describedby", hintId);
        money.appendChild(input);
        wrap.appendChild(money);

        var partsLabel = node("label", "choice p-parts");
        var cb = node("input");
        cb.type = "checkbox";
        cb.checked = parts;
        partsLabel.appendChild(cb);
        partsLabel.appendChild(document.createTextNode("+ parts"));
        wrap.appendChild(partsLabel);

        var reset = node("button", "btn btn-line btn--sm p-reset", "Reset");
        reset.type = "button";
        reset.setAttribute("aria-label", "Reset " + group.title + " " + r.label + " to the default");
        wrap.appendChild(reset);
        row.appendChild(wrap);

        var hint = node("p", "p-row__hint");
        hint.id = hintId;
        row.appendChild(hint);

        var entry = { def: r, input: input, cb: cb, row: row, hint: hint, reset: reset, error: "" };
        state.rows.push(entry);
        function refresh() { paintRow(entry); paintDirty(); }
        input.addEventListener("input", refresh);
        cb.addEventListener("change", refresh);
        reset.addEventListener("click", function () {
          input.value = r.defFrom == null ? "" : String(r.defFrom);
          cb.checked = r.defParts;
          refresh();
          input.focus();
        });
        paintRow(entry);
        box.appendChild(row);
      });
      el.groups.appendChild(box);
    });
    paintDirty();
  }

  function readRow(entry) {
    var raw = entry.input.value.trim().replace(/^\$/, "").replace(/,/g, "");
    if (raw === "") return { from: null, partsExtra: entry.cb.checked };
    if (!/^\d+$/.test(raw) || Number(raw) > 100000) return { error: "Whole dollars only, like 79." };
    return { from: Number(raw), partsExtra: entry.cb.checked };
  }

  function differs(entry, v) {
    return v.from !== entry.def.defFrom || v.partsExtra !== entry.def.defParts;
  }

  function describe(entry, v) {
    var d = entry.def;
    var def = d.defFrom == null ? (d.quoted || "Quoted after diagnosis") : "$" + d.defFrom + (d.defParts ? " + parts" : "");
    var shows = v.from == null ? (d.quoted || "Quoted after diagnosis") : "From $" + v.from + (v.partsExtra ? " + parts" : "");
    return differs(entry, v) ? "Shows: " + shows + " · default " + def : "Shows: " + shows + " (default)";
  }

  function paintRow(entry) {
    var v = readRow(entry);
    entry.error = v.error || "";
    entry.row.classList.toggle("has-error", Boolean(v.error));
    entry.input.setAttribute("aria-invalid", v.error ? "true" : "false");
    entry.hint.className = "p-row__hint" + (v.error ? " error" : "");
    entry.hint.textContent = v.error || describe(entry, v);
    var changed = !v.error && differs(entry, v);
    entry.row.classList.toggle("is-changed", changed);
    entry.reset.hidden = !(v.error || changed);
  }

  function paintDirty() {
    var n = state.rows.filter(function (e) { var v = readRow(e); return !v.error && differs(e, v); }).length;
    el.dirty.textContent = n ? n + (n === 1 ? " price differs" : " prices differ") + " from the defaults" : "All prices are the defaults";
  }

  /* ---------- load + save ---------- */

  function load() {
    if (!getToken()) return;
    state.loading = true;
    setStatus("Loading…");
    api("GET", "/admin/prices")
      .then(function (res) { state.loaded = true; setStatus(""); render(res.prices); })
      .catch(function (error) {
        if (error.auth) return;
        setStatus("Couldn't load saved prices: " + error.message + " Showing the defaults.", "error");
        render(null);
      })
      .then(function () { state.loading = false; });
  }

  el.form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (state.saving) return;
    var body = { faults: {}, addons: {} };
    var firstBad = null;
    state.rows.forEach(function (e) {
      var v = readRow(e);
      if (v.error) { if (!firstBad) firstBad = e; return; }
      if (differs(e, v)) body[e.def.map][e.def.key] = { from: v.from, partsExtra: v.partsExtra };
    });
    if (firstBad) {
      setStatus("Fix the price marked in red: " + firstBad.def.label + ".", "error");
      firstBad.input.focus();
      return;
    }
    state.saving = true;
    el.save.disabled = true;
    el.save.textContent = "Saving…";
    setStatus("");
    api("PUT", "/admin/prices", body)
      .then(function (res) {
        render(res.prices);
        setStatus("Prices saved. The site shows them within a minute.", "ok");
        try { window.dispatchEvent(new CustomEvent("ffi:prices-saved", { detail: res.prices })); } catch (e) { /* old browser */ }
      })
      .catch(function (error) {
        if (!error.auth) setStatus("Couldn't save: " + error.message, "error");
      })
      .then(function () {
        state.saving = false;
        el.save.disabled = false;
        el.save.textContent = "Save prices";
        el.status.focus({ preventScroll: false });
      });
  });

  /* ---------- follow the tab + sign-in ---------- */

  function signedIn() { return Boolean(tokenForm && tokenForm.hidden && getToken()); }
  function onChange() {
    if (!signedIn()) {
      state.loaded = false;
      el.groups.textContent = "";
      setStatus("");
      return;
    }
    if (!panel.hidden && !state.loaded && !state.loading) load();
  }
  if (window.MutationObserver) {
    new MutationObserver(onChange).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    if (tokenForm) new MutationObserver(onChange).observe(tokenForm, { attributes: true, attributeFilter: ["hidden"] });
  }
  onChange();
})();
