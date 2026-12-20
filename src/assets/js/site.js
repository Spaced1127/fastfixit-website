/* FastFixIt Electronics: shared page behavior (menu, hero photos, analytics).
   Contact details are written into the pages when the site is built,
   so nothing here is needed for them to show. */
(function () {
  "use strict";
  var config = window.FFI_CONFIG || {};

  // Mobile menu
  var menu = document.querySelector("[data-menu]");
  var nav = document.getElementById("nav");
  if (menu && nav) {
    menu.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      menu.setAttribute("aria-expanded", open ? "true" : "false");
      menu.textContent = open ? "Close" : "Menu";
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && nav.classList.contains("open")) { menu.click(); menu.focus(); }
    });
  }

  // Hero photos: the first shows at once; the others load after the page
  // has finished loading, then rotate slowly.
  var stage = document.querySelector("[data-rotate]");
  if (stage) {
    var slides = Array.prototype.slice.call(stage.querySelectorAll("img"));
    var still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (slides.length > 1 && !still) {
      var load = function () {
        slides.forEach(function (img) {
          if (img.dataset.srcset) img.srcset = img.dataset.srcset;
          if (img.dataset.src) img.src = img.dataset.src;
        });
        var i = 0;
        setInterval(function () {
          if (document.hidden) return;
          slides[i].classList.remove("on");
          i = (i + 1) % slides.length;
          slides[i].classList.add("on");
        }, 6000);
      };
      if (document.readyState === "complete") load(); else window.addEventListener("load", load);
    }
  }

  // Away notice: set from the admin page (Away tab). Shows a banner at the
  // top of every page, and fills any [data-away-note] box (repair form).
  // The answer is cached for 5 minutes so browsing doesn't refetch it.
  (function away() {
    var base = String(config.apiBase || "").replace(/\/+$/, "");
    if (!base || !window.fetch) return;
    var KEY = "ffi-away";
    function show(a) {
      if (!a || !a.active) return;
      var back = "";  // dates are for scheduling only; customers just see the message
      var bar = document.createElement("div");
      bar.className = "away";
      bar.setAttribute("role", "status");
      var inner = document.createElement("div");
      inner.className = "wrap away-in";
      var t = document.createElement("strong");
      t.textContent = a.title + ".";
      var m = document.createElement("span");
      m.textContent = " " + a.message + back;
      inner.appendChild(t); inner.appendChild(m);
      bar.appendChild(inner);
      var top = document.querySelector(".top");
      if (top) top.parentNode.insertBefore(bar, top); else document.body.insertBefore(bar, document.body.firstChild);
      var notes = document.querySelectorAll("[data-away-note]");
      for (var i = 0; i < notes.length; i++) {
        notes[i].textContent = "";
        var h = document.createElement("strong");
        h.textContent = a.title + ". ";
        notes[i].appendChild(h);
        notes[i].appendChild(document.createTextNode(a.message + back + " You can still send a request; I'll reply when I'm back."));
        notes[i].hidden = false;
      }
    }
    function prettyDay(day) {
      var p = String(day).split("-");
      if (p.length !== 3) return day;
      var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12));
      return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    }
    try {
      var cached = JSON.parse(sessionStorage.getItem(KEY) || "null");
      if (cached && Date.now() - cached.at < 300000) { show(cached.away); return; }
    } catch (e) {}
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 3000);
    fetch(base + "/status", ctrl ? { signal: ctrl.signal } : {})
      .then(function (r) { return r.json(); })
      .then(function (res) {
        clearTimeout(timer);
        var a = res && res.ok ? res.away : null;
        try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), away: a })); } catch (e) {}
        show(a);
      })
      .catch(function () { clearTimeout(timer); });
  })();

  // Optional privacy-friendly analytics (set the token in site.json)
  var token = (config.cloudflareAnalyticsToken || "").trim();
  if (token) {
    var s = document.createElement("script");
    s.defer = true;
    s.src = "https://static.cloudflareinsights.com/beacon.min.js";
    s.setAttribute("data-cf-beacon", JSON.stringify({ token: token }));
    document.head.appendChild(s);
  }
})();
