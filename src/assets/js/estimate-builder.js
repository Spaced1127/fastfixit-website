/* FastFixIt Electronics — estimate builder (estimate.html)
   Device -> problems (many) -> add-ons, with a running ticket.
   Prices come from data.js (FFI_DATA), updated live by prices.js.
   State lives in the URL hash so an estimate can be shared:
   #d=console&f=no-video,overheat&a=thermal */
(function () {
  "use strict";

  var root = document.querySelector("[data-eb]");
  var data = window.FFI_DATA;
  if (!root || !data) return;

  var config = window.FFI_CONFIG || {};
  var section = root.parentElement;
  function q(sel) { return root.querySelector(sel); }

  var el = {
    devices: q("[data-eb-devices]"),
    faults: q("[data-eb-faults]"),
    faultHint: q("[data-eb-fault-hint]"),
    addons: q("[data-eb-addons]"),
    addonHint: q("[data-eb-addon-hint]"),
    ticket: q("#eb-ticket"),
    ticketDevice: q("[data-eb-ticket-device]"),
    lines: q("[data-eb-lines]"),
    empty: q("[data-eb-empty]"),
    totals: q("[data-eb-totals]"),
    known: q("[data-eb-known]"),
    parts: q("[data-eb-parts]"),
    quoted: q("[data-eb-quoted]"),
    actions: q("[data-eb-actions]"),
    start: q("[data-eb-start]"),
    sms: q("[data-eb-sms]"),
    email: q("[data-eb-email]"),
    copy: q("[data-eb-copy]"),
    resetWrap: q("[data-eb-reset-wrap]"),
    bar: section.querySelector("[data-eb-bar]"),
    barText: section.querySelector("[data-eb-bar-text]"),
    barLink: section.querySelector("[data-eb-bar-link]"),
    status: section.querySelector("[data-eb-status]")
  };

  var state = { device: null, faults: [], addons: [] };

  /* ---------- helpers ---------- */
  function findDevice(id) {
    for (var i = 0; i < data.devices.length; i++) if (data.devices[i].id === id) return data.devices[i];
    return null;
  }
  function addonsFor(device) {
    if (!device) return [];
    return (data.addons || []).filter(function (a) {
      return a.devices === "all" || (Array.isArray(a.devices) && a.devices.indexOf(device.id) !== -1);
    });
  }
  function priceLabel(item) {
    if (item.from == null) return item.quoted || "Quoted after diagnosis";
    return "$" + item.from + (item.partsExtra ? " + parts" : "");
  }
  function selectedFaults() {
    if (!state.device) return [];
    return state.device.faults.filter(function (f) { return state.faults.indexOf(f.id) !== -1; });
  }
  function selectedAddons() {
    return addonsFor(state.device).filter(function (a) { return state.addons.indexOf(a.id) !== -1; });
  }
  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function plural(n, word) { return n + " " + word + (n === 1 ? "" : "s"); }

  /* ---------- totals ---------- */
  function totals() {
    var items = selectedFaults().concat(selectedAddons());
    var known = 0, quoted = 0, parts = false;
    items.forEach(function (i) {
      if (i.from == null) quoted++;
      else { known += i.from; if (i.partsExtra) parts = true; }
    });
    return { items: items, known: known, quoted: quoted, parts: parts };
  }

  /* ---------- URL hash ---------- */
  function readHash() {
    var params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    var device = findDevice(params.get("d") || "");
    state.device = device;
    state.faults = [];
    state.addons = [];
    if (!device) return;
    var faultIds = device.faults.map(function (f) { return f.id; });
    var addonIds = addonsFor(device).map(function (a) { return a.id; });
    (params.get("f") || "").split(",").forEach(function (id) {
      if (faultIds.indexOf(id) !== -1 && state.faults.indexOf(id) === -1) state.faults.push(id);
    });
    (params.get("a") || "").split(",").forEach(function (id) {
      if (addonIds.indexOf(id) !== -1 && state.addons.indexOf(id) === -1) state.addons.push(id);
    });
  }
  function hashString() {
    if (!state.device) return "";
    var parts = ["d=" + encodeURIComponent(state.device.id)];
    var f = selectedFaults().map(function (x) { return x.id; });
    var a = selectedAddons().map(function (x) { return x.id; });
    if (f.length) parts.push("f=" + f.map(encodeURIComponent).join(","));
    if (a.length) parts.push("a=" + a.map(encodeURIComponent).join(","));
    return parts.join("&");
  }
  function writeHash() {
    var h = hashString();
    var url = window.location.pathname + window.location.search + (h ? "#" + h : "");
    if (window.history && history.replaceState) history.replaceState(null, "", url);
    else window.location.hash = h;
  }
  function shareUrl() {
    var base = String(config.siteUrl || window.location.origin).replace(/\/+$/, "");
    var h = hashString();
    return base + "/estimate.html" + (h ? "#" + h : "");
  }

  /* ---------- summary text ---------- */
  function summaryLines() {
    var t = totals();
    var lines = ["Device: " + state.device.label, "", "Problems:"];
    selectedFaults().forEach(function (f) { lines.push("- " + f.label + ": " + priceLabel(f)); });
    var adds = selectedAddons();
    if (adds.length) {
      lines.push("", "Add-ons:");
      adds.forEach(function (a) { lines.push("- " + a.label + ": " + priceLabel(a)); });
    }
    lines.push("");
    lines.push("Known prices: $" + t.known + (t.parts ? " + parts" : ""));
    if (t.quoted) lines.push("Quoted after diagnosis: " + plural(t.quoted, "item"));
    return lines;
  }
  function summaryText() {
    return ["FastFixIt repair estimate"].concat(summaryLines(), [
      "",
      "Estimate, not a quote. Diagnosis is free; you approve a written quote before any work.",
      shareUrl()
    ]).join("\n");
  }
  function messageText() {
    return ["Hi, I built this estimate on your website:", ""].concat(summaryLines(), ["", shareUrl()]).join("\n");
  }

  /* ---------- rendering ---------- */
  function choice(type, name, id, checked, label, price, note) {
    var wrap = make("label", "eb-choice" + (type === "radio" ? " eb-chip" : ""));
    var input = document.createElement("input");
    input.type = type;
    input.name = name;
    input.value = id;
    input.id = "eb-" + name + "-" + id;
    input.checked = checked;
    wrap.htmlFor = input.id;
    wrap.appendChild(input);
    if (type === "radio") {
      wrap.appendChild(make("span", "eb-chip-text", label));
      return { wrap: wrap, input: input };
    }
    var text = make("span", "eb-choice-text");
    text.appendChild(make("span", "eb-choice-label", label));
    if (note) text.appendChild(make("span", "eb-choice-note", note));
    wrap.appendChild(text);
    var p = make("span", "eb-price" + (price.indexOf("$") === 0 ? "" : " is-quoted"), price);
    wrap.appendChild(p);
    return { wrap: wrap, input: input };
  }

  function renderDevices() {
    el.devices.textContent = "";
    data.devices.forEach(function (device) {
      var c = choice("radio", "device", device.id, !!state.device && state.device.id === device.id, device.label);
      c.input.addEventListener("change", function () {
        if (!c.input.checked) return;
        var prev = state.device;
        state.device = device;
        // Keep problems/add-ons that also exist on the new device
        var faultIds = device.faults.map(function (f) { return f.id; });
        var addonIds = addonsFor(device).map(function (a) { return a.id; });
        state.faults = prev ? state.faults.filter(function (id) { return faultIds.indexOf(id) !== -1; }) : [];
        state.addons = prev ? state.addons.filter(function (id) { return addonIds.indexOf(id) !== -1; }) : [];
        if (device.faults.length === 1 && !state.faults.length) state.faults = [device.faults[0].id];
        renderLists();
        changed(true);
      });
      el.devices.appendChild(c.wrap);
    });
  }

  function toggle(list, id, on) {
    var i = list.indexOf(id);
    if (on && i === -1) list.push(id);
    if (!on && i !== -1) list.splice(i, 1);
  }

  function renderLists() {
    el.faults.textContent = "";
    el.addons.textContent = "";
    var device = state.device;
    if (!device) {
      el.faultHint.textContent = "Pick a device first.";
      el.addonHint.textContent = "Pick a device first.";
      el.addonHint.hidden = false;
      return;
    }
    el.faultHint.textContent = "Check everything that applies. Not sure? Pick the closest, or “Something else”.";
    device.faults.forEach(function (fault) {
      var c = choice("checkbox", "fault", fault.id, state.faults.indexOf(fault.id) !== -1, fault.label, priceLabel(fault));
      c.input.addEventListener("change", function () {
        toggle(state.faults, fault.id, c.input.checked);
        changed(true);
      });
      el.faults.appendChild(c.wrap);
    });
    var list = addonsFor(device);
    el.addonHint.hidden = !!list.length;
    el.addonHint.textContent = list.length ? "" : "No add-ons for this device.";
    list.forEach(function (addon) {
      var c = choice("checkbox", "addon", addon.id, state.addons.indexOf(addon.id) !== -1, addon.label, priceLabel(addon), addon.note);
      c.input.addEventListener("change", function () {
        toggle(state.addons, addon.id, c.input.checked);
        changed(true);
      });
      el.addons.appendChild(c.wrap);
    });
  }

  function renderTicket() {
    var t = totals();
    var faults = selectedFaults();
    el.lines.textContent = "";
    el.ticketDevice.textContent = state.device ? state.device.label : "No device picked yet.";
    t.items.forEach(function (item) {
      var li = make("li", item.from == null ? "is-quoted" : "");
      li.appendChild(make("span", "eb-line-label", item.label));
      li.appendChild(make("span", "eb-line-price", priceLabel(item)));
      el.lines.appendChild(li);
    });
    var has = faults.length > 0;
    el.lines.hidden = !t.items.length;
    el.empty.hidden = has;
    el.empty.textContent = state.device
      ? (t.items.length ? "Check at least one problem to send this estimate." : "Check the problems that apply and they'll show up here with their starting prices.")
      : "Pick a device, then check the problems. They'll show up here with their starting prices.";
    el.totals.hidden = !t.items.length;
    el.known.textContent = "$" + t.known;
    el.parts.hidden = !t.parts;
    el.quoted.textContent = plural(t.quoted, "item");
    el.actions.hidden = !has;
    el.resetWrap.hidden = has || !state.device;

    if (has) {
      var phone = String(config.phone || "").replace(/[^\d+]/g, "");
      if (phone && phone.charAt(0) !== "+") phone = "+1" + phone.slice(-10);
      var body = messageText();
      el.sms.href = "sms:" + phone + "?&body=" + encodeURIComponent(body);
      el.sms.hidden = !phone;
      var email = String(config.email || "");
      el.email.href = "mailto:" + email + "?subject=" + encodeURIComponent("Repair estimate: " + state.device.label) + "&body=" + encodeURIComponent(body);
      el.email.hidden = !email;
      el.start.href = "request.html?device=" + encodeURIComponent(state.device.id) +
        "&fault=" + encodeURIComponent(faults[0].id) +
        "&estimate=" + encodeURIComponent(summaryLines().join("\n")) + "#request-form";
    }

    // Mobile bar
    if (el.bar) {
      el.barText.textContent = !t.items.length ? "" :
        plural(t.items.length, "item") + " · $" + t.known + (t.parts ? " + parts" : "") +
        (t.quoted ? " · " + t.quoted + " quoted" : "");
      updateBar();
    }
  }

  var announceTimer = null;
  function announce() {
    if (!el.status) return;
    window.clearTimeout(announceTimer);
    announceTimer = window.setTimeout(function () {
      var t = totals();
      if (!state.device) { el.status.textContent = "Estimate cleared."; return; }
      if (!t.items.length) { el.status.textContent = state.device.label + " selected. Check the problems that apply."; return; }
      el.status.textContent = "Estimate: " + plural(t.items.length, "item") + ". Known prices $" + t.known +
        (t.parts ? " plus parts" : "") + "." + (t.quoted ? " " + plural(t.quoted, "item") + " quoted after diagnosis." : "");
    }, 350);
  }

  function changed(speak) {
    renderTicket();
    writeHash();
    if (speak) announce();
  }

  /* ---------- mobile bottom bar ---------- */
  var ticketVisible = false;
  var mobile = window.matchMedia("(max-width: 860px)");
  function updateBar() {
    var show = mobile.matches && !ticketVisible && totals().items.length > 0;
    el.bar.hidden = !show;
    document.body.classList.toggle("eb-bar-on", show);
  }
  if (el.bar) {
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        ticketVisible = entries[0].isIntersecting;
        updateBar();
      }, { threshold: 0.15 }).observe(el.ticket);
    }
    if (mobile.addEventListener) mobile.addEventListener("change", updateBar);
    el.barLink.addEventListener("click", function (e) {
      e.preventDefault();
      var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.ticket.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
      el.ticket.focus({ preventScroll: true });
    });
  }

  /* ---------- copy + reset ---------- */
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  var copyLabel = el.copy.textContent;
  var copyTimer = null;
  el.copy.addEventListener("click", function () {
    var text = summaryText();
    var done = function (ok) {
      el.copy.textContent = ok ? "Copied" : "Couldn't copy";
      if (el.status) el.status.textContent = ok ? "Summary copied." : "Couldn't copy. Use Text or Email instead.";
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(function () { el.copy.textContent = copyLabel; }, 2000);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  });

  Array.prototype.forEach.call(root.querySelectorAll("[data-eb-reset]"), function (btn) {
    btn.addEventListener("click", function () {
      state.device = null;
      state.faults = [];
      state.addons = [];
      renderDevices();
      renderLists();
      changed(true);
      var first = el.devices.querySelector("input");
      if (first) first.focus();
    });
  });

  window.addEventListener("hashchange", function () {
    if (window.location.hash.replace(/^#/, "") === hashString()) return;
    readHash();
    renderDevices();
    renderLists();
    renderTicket();
  });

  /* ---------- start ---------- */
  function renderAll() {
    renderDevices();
    renderLists();
    renderTicket();
  }
  readHash();
  renderAll();
  writeHash();

  // Admin prices may arrive a moment later: re-render with them.
  if (window.FFI_PRICES_READY) {
    window.FFI_PRICES_READY.then(function (changedPrices) {
      if (!changedPrices) return;
      var focusedId = document.activeElement && root.contains(document.activeElement) ? document.activeElement.id : "";
      renderAll();
      if (focusedId) {
        var again = document.getElementById(focusedId);
        if (again) again.focus();
      }
    });
  }
})();
