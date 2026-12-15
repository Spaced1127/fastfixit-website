/* FastFixIt Electronics — live price overrides
   Prices saved in the admin override the ones in data.js, without a
   rebuild. This loads them from the API and merges them into
   window.FFI_DATA. If the API is slow (3 s) or down, the data.js
   prices stay as they are. window.FFI_PRICES_READY always resolves
   (true if overrides were applied, false if not). */
(function () {
  "use strict";

  var data = window.FFI_DATA;
  var config = window.FFI_CONFIG || {};
  var base = String(config.apiBase || "").trim().replace(/\/+$/, "");

  function apply(target, override) {
    if (!target || !override || typeof override !== "object") return false;
    var changed = false;
    if ("from" in override) {
      var from = override.from;
      if (from === null || (typeof from === "number" && isFinite(from) && from >= 0)) {
        target.from = from === null ? null : Math.round(from);
        changed = true;
      }
    }
    if ("partsExtra" in override) {
      target.partsExtra = !!override.partsExtra;
      changed = true;
    }
    return changed;
  }

  function merge(prices) {
    if (!prices || typeof prices !== "object") return false;
    var changed = false;
    var faults = prices.faults || {};
    var addons = prices.addons || {};
    (data.devices || []).forEach(function (device) {
      (device.faults || []).forEach(function (fault) {
        var key = device.id + ":" + fault.id;
        if (Object.prototype.hasOwnProperty.call(faults, key) && apply(fault, faults[key])) changed = true;
      });
    });
    (data.addons || []).forEach(function (addon) {
      if (Object.prototype.hasOwnProperty.call(addons, addon.id) && apply(addon, addons[addon.id])) changed = true;
    });
    return changed;
  }

  function load() {
    if (!data || !base || !window.fetch) return Promise.resolve(false);
    var controller = window.AbortController ? new AbortController() : null;
    var timer = window.setTimeout(function () {
      if (controller) controller.abort();
    }, 3000);
    var request = fetch(base + "/prices", {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller ? controller.signal : undefined
    })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (body) {
        return !!(body && body.ok && merge(body.prices));
      });
    var timeout = new Promise(function (resolve) {
      window.setTimeout(function () { resolve(false); }, 3100);
    });
    return Promise.race([request, timeout])
      .catch(function () { return false; })
      .then(function (changed) {
        window.clearTimeout(timer);
        return changed;
      });
  }

  window.FFI_PRICES_READY = load();
})();
