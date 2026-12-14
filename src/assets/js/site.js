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
