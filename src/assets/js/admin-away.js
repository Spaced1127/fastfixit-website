/* FastFixIt Electronics — admin "Away" tab.
   Turns the site-wide away notice on or off (GET/PUT /admin/away).
   Shares the admin token with admin.js through sessionStorage
   ("ffi-admin-token"). Rendered with textContent. */
(function () {
  "use strict";

  var config = window.FFI_CONFIG || {};
  var TOKEN_KEY = "ffi-admin-token";
  var apiBase = String(config.apiBase || "").trim().replace(/\/+$/, "");

  function $(sel, root) { return (root || document).querySelector(sel); }
  var panel = $("[data-panel=away]");
  if (!panel) return;
  var tokenForm = $("[data-token-form]");
  var alertBox = $("[data-admin-alert]");
  var signoutButton = $("[data-admin-signout]");

  var el = {
    status: $("[data-away-status]"),
    form: $("[data-away-form]"),
    enabled: $("[data-away-enabled]"),
    title: $("[data-away-title]"),
    message: $("[data-away-message]"),
    from: $("[data-away-from]"),
    until: $("[data-away-until]"),
    pt: $("[data-away-pt]"),
    pm: $("[data-away-pm]"),
    save: $("[data-away-save]"),
    state: $("[data-away-state]"),
    badge: $("[data-away-badge]")
  };
  var state = { loaded: false, loading: false, saving: false };

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
  }

  function setStatus(message, kind) {
    el.status.textContent = message || "";
    el.status.className = "sale-status" + (message ? (kind === "error" ? " alert" : " note") : "");
  }

  function api(method, body) {
    if (!apiBase) return Promise.reject(new Error("Set apiBase in site.json to the Worker URL."));
    var init = { method: method, headers: { Authorization: "Bearer " + getToken() } };
    if (body) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
    return fetch(apiBase + "/admin/away", init).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (result) {
        if (response.status === 401 || response.status === 403) {
          if (signoutButton) signoutButton.click();
          if (alertBox) { alertBox.textContent = "Token rejected — paste it again."; alertBox.hidden = false; }
          throw new Error("Token rejected.");
        }
        if (!response.ok || !result || !result.ok) {
          throw new Error((result && result.error) || "The server had a problem (error " + response.status + "). Try again.");
        }
        return result;
      });
    }, function () { throw new Error("Can't reach the server. Check your connection and try again."); });
  }

  function prettyDay(day) {
    var p = String(day || "").split("-");
    if (p.length !== 3) return "";
    return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12))
      .toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  }

  function preview() {
    var title = el.title.value.trim() || "I'm away";
    var back = el.until.value ? " Away through " + prettyDay(el.until.value) + "." : "";
    el.pt.textContent = title + ".";
    el.pm.textContent = " " + (el.message.value.trim() || "Your message shows here.") + back;
  }

  function describe(away, active) {
    el.badge.hidden = !active;
    if (!away.enabled) return "Off. Customers don't see a notice.";
    if (active) return away.until ? "On now. Turns off after " + prettyDay(away.until) + "." : "On now, until you switch it off.";
    return away.from ? "Scheduled. Shows from " + prettyDay(away.from) + "." : "Ended. The end date has passed.";
  }

  function fill(away, active) {
    el.enabled.checked = Boolean(away.enabled);
    el.title.value = away.title || "I'm away";
    el.message.value = away.message || "";
    el.from.value = away.from || "";
    el.until.value = away.until || "";
    el.state.textContent = describe(away, active);
    preview();
  }

  function load() {
    state.loading = true;
    setStatus("Loading…");
    api("GET").then(function (res) {
      state.loaded = true; setStatus(""); fill(res.away, res.active);
    }).catch(function (err) { setStatus(err.message, "error"); })
      .then(function () { state.loading = false; });
  }

  ["input", "change"].forEach(function (type) { el.form.addEventListener(type, preview); });

  el.form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (state.saving) return;
    state.saving = true;
    el.save.disabled = true;
    setStatus("Saving…");
    api("PUT", {
      enabled: el.enabled.checked,
      title: el.title.value,
      message: el.message.value,
      from: el.from.value,
      until: el.until.value
    }).then(function (res) {
      fill(res.away, res.active);
      setStatus(res.active ? "Saved. The notice shows on the site within a few minutes." : "Saved.");
      try { sessionStorage.removeItem("ffi-away"); } catch (e) {}
    }).catch(function (err) { setStatus(err.message, "error"); })
      .then(function () { state.saving = false; el.save.disabled = false; });
  });

  function signedIn() { return Boolean(tokenForm && tokenForm.hidden && getToken()); }
  function onChange() {
    if (!signedIn()) { state.loaded = false; return; }
    if (!state.loaded && !state.loading) load();   // load on sign-in so the tab badge is right
  }
  if (window.MutationObserver) {
    new MutationObserver(onChange).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    if (tokenForm) new MutationObserver(onChange).observe(tokenForm, { attributes: true, attributeFilter: ["hidden"] });
  }
  onChange();
})();
