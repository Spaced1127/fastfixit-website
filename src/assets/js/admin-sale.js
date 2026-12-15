/* FastFixIt Electronics — admin tabs + "For sale" manager.
   Shares the admin token with admin.js through sessionStorage ("ffi-admin-token").
   Everything from the API is rendered with textContent. */
(function () {
  "use strict";

  var config = window.FFI_CONFIG || {};
  var TOKEN_KEY = "ffi-admin-token";
  var TAB_KEY = "ffi-admin-tab";
  var MAX_PHOTOS = 8;
  var MAX_EDGE = 1600;
  var MAX_BYTES = 1.5 * 1024 * 1024;

  var apiBase = String(config.apiBase || "").trim();
  if (!apiBase && config.formEndpoint) {
    try { apiBase = new URL(config.formEndpoint).origin; } catch (e) { apiBase = ""; }
  }
  apiBase = apiBase.replace(/\/+$/, "");

  var STATUSES = [
    ["available", "Available"],
    ["hold", "On hold"],
    ["sold", "Sold"],
    ["hidden", "Hidden"]
  ];
  var CONTACT_LABELS = { text: "Prefers text", call: "Prefers a call", email: "Prefers email" };

  function $(sel, root) { return (root || document).querySelector(sel); }

  var tokenForm = $("[data-token-form]");
  var alertBox = $("[data-admin-alert]");
  var signoutButton = $("[data-admin-signout]");
  var tabsBar = $("[data-admin-tabsbar]");
  var tabs = Array.prototype.slice.call(document.querySelectorAll("[role=tab][data-tab]"));
  // Every [data-panel] section is a tab panel, so other admin scripts
  // (Quotes, Prices, Guides) only add markup and watch their panel's hidden attribute.
  var panels = {};
  Array.prototype.forEach.call(document.querySelectorAll("[data-panel]"), function (p) {
    panels[p.getAttribute("data-panel")] = p;
  });
  if (!tabsBar || !panels.sale) return;

  var el = {
    count: $("[data-sale-count]"),
    status: $("[data-sale-status]"),
    holds: $("[data-sale-holds]"),
    holdList: $("[data-sale-holdlist]"),
    toolbar: $("[data-sale-toolbar]"),
    add: $("[data-sale-add]"),
    refresh: $("[data-sale-refresh]"),
    form: $("[data-sale-form]"),
    formTitle: $("[data-sale-form-title]"),
    grid: $("[data-sale-grid]"),
    files: Array.prototype.slice.call(document.querySelectorAll("[data-sale-file]")),
    pick: $("[data-sale-pick]"),
    photoHint: $("[data-sale-photo-hint]"),
    progress: $("[data-sale-progress]"),
    formErr: $("[data-sale-formerr]"),
    save: $("[data-sale-save]"),
    cancel: $("[data-sale-cancel]"),
    empty: $("[data-sale-empty]"),
    list: $("[data-sale-list]")
  };

  var state = {
    items: [],
    holds: [],
    loaded: false,
    loading: false,
    editing: null,   // item being edited (null = new)
    pending: [],     // [{ file, url }] photos chosen for a not-yet-saved item
    busy: false,
    signedIn: false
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

  function statusLabel(value) {
    for (var i = 0; i < STATUSES.length; i += 1) if (STATUSES[i][0] === value) return STATUSES[i][1];
    return value || "";
  }

  function formatPrice(price) {
    var n = Number(price);
    if (!isFinite(n)) return "";
    return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  }

  function formatTime(value) {
    if (!value) return "";
    try {
      return new Intl.DateTimeFormat("en-US", {
        month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
      }).format(new Date(value));
    } catch (e) { return String(value); }
  }

  function photoUrl(photo) { return typeof photo === "string" ? photo : (photo && photo.url) || ""; }
  function photoKey(photo) {
    if (photo && typeof photo === "object" && photo.key) return photo.key;
    var url = photoUrl(photo);
    return url.split("/").pop();
  }

  function setStatus(message, kind) {
    el.status.textContent = message || "";
    el.status.className = "sale-status" + (message ? (kind === "error" ? " alert" : " note") : "");
  }

  function setFormError(message) {
    el.formErr.textContent = message || "";
    el.formErr.hidden = !message;
    if (message) el.formErr.scrollIntoView({ block: "nearest" });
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
                response.status === 404 ? "That listing no longer exists. Tap Refresh." :
                response.status === 429 ? "Too many requests. Wait a minute and try again." :
                "The server had a problem (error " + response.status + "). Try again.";
            }
            throw new Error(msg);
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
    if (signoutButton) signoutButton.click(); // admin.js clears the token and shows the token form
    if (alertBox) {
      alertBox.textContent = "Token rejected — paste it again.";
      alertBox.hidden = false;
      alertBox.focus();
    }
  }

  /* ---------- tabs ---------- */

  function savedTab() {
    var t = "";
    try { t = sessionStorage.getItem(TAB_KEY) || ""; } catch (e) { t = ""; }
    return panels[t] ? t : "repairs";
  }

  function selectTab(name, focus) {
    tabs.forEach(function (tab) {
      var on = tab.getAttribute("data-tab") === name;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
    Object.keys(panels).forEach(function (key) {
      if (panels[key]) panels[key].hidden = key !== name;
    });
    try { sessionStorage.setItem(TAB_KEY, name); } catch (e) { /* ignore */ }
    if (name === "sale" && !state.loaded && !state.loading) loadInventory();
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener("click", function () { selectTab(tab.getAttribute("data-tab"), false); });
    tab.addEventListener("keydown", function (event) {
      var next = null;
      if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
      else if (event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
      else if (event.key === "Home") next = tabs[0];
      else if (event.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        event.preventDefault();
        selectTab(next.getAttribute("data-tab"), true);
      }
    });
  });

  /* admin.js hides the token form once the token works and shows it again on
     sign-out or rejection. Follow that instead of changing admin.js. */
  function syncGate() {
    var signedIn = Boolean(tokenForm && tokenForm.hidden && getToken());
    if (signedIn === state.signedIn) return;
    state.signedIn = signedIn;
    tabsBar.hidden = !signedIn;
    if (signedIn) {
      selectTab(savedTab(), false);
      if (!state.loaded && !state.loading) loadInventory(); // fills the hold-request count
    } else {
      Object.keys(panels).forEach(function (key) { if (panels[key]) panels[key].hidden = true; });
      state.loaded = false;
      state.items = [];
      state.holds = [];
      closeForm();
      el.list.textContent = "";
      el.holdList.textContent = "";
      el.holds.hidden = true;
      el.count.hidden = true;
      setStatus("");
    }
  }

  if (tokenForm && window.MutationObserver) {
    new MutationObserver(syncGate).observe(tokenForm, { attributes: true, attributeFilter: ["hidden"] });
  }
  Object.keys(panels).forEach(function (key) { if (panels[key]) panels[key].hidden = true; });
  syncGate();

  /* ---------- load + render ---------- */

  function loadInventory() {
    if (!getToken()) return Promise.resolve();
    state.loading = true;
    if (!state.loaded) setStatus("Loading…");
    return api("GET", "/admin/inventory")
      .then(function (result) {
        state.items = result.items || [];
        state.holds = result.holds || [];
        state.loaded = true;
        setStatus("");
        render();
      })
      .catch(function (error) {
        if (!error.auth) setStatus(error.message, "error");
      })
      .then(function () { state.loading = false; });
  }

  function render() {
    renderHolds();
    renderList();
  }

  function renderHolds() {
    var open = state.holds.filter(function (h) { return (h.status || "new") === "new"; });
    el.count.textContent = String(open.length);
    el.count.hidden = open.length === 0;
    el.count.setAttribute("aria-label", open.length + " new hold " + (open.length === 1 ? "request" : "requests"));
    el.holds.hidden = open.length === 0 || !el.form.hidden;
    el.holdList.textContent = "";

    open.forEach(function (hold) {
      var card = node("article", "sale-hold");
      var head = node("div", "sale-hold__head");
      head.appendChild(node("strong", "sale-hold__name", hold.name || "No name"));
      head.appendChild(node("span", "sale-hold__time", formatTime(hold.createdAt)));
      card.appendChild(head);

      card.appendChild(node("p", "sale-hold__item", "Wants: " + (hold.itemTitle || "an item")));

      var contactBits = [];
      if (CONTACT_LABELS[hold.contact]) contactBits.push(CONTACT_LABELS[hold.contact]);
      if (hold.phone) contactBits.push(hold.phone);
      if (hold.email) contactBits.push(hold.email);
      if (contactBits.length) card.appendChild(node("p", "sale-hold__contact", contactBits.join(" · ")));
      if (hold.message) card.appendChild(node("p", "sale-hold__msg", hold.message));
      if (hold.reference) card.appendChild(node("p", "sale-hold__ref", hold.reference));

      var actions = node("div", "sale-hold__actions");
      var phone = String(hold.phone || "").replace(/[^\d+]/g, "");
      if (phone) {
        var sms = node("a", "btn btn-line btn--sm", "Text");
        sms.href = "sms:" + phone;
        actions.appendChild(sms);
      }
      if (hold.email) {
        var mail = node("a", "btn btn-line btn--sm", "Email");
        mail.href = "mailto:" + encodeURIComponent(hold.email).replace(/%40/g, "@") +
          "?subject=" + encodeURIComponent("Your hold request: " + (hold.itemTitle || ""));
        actions.appendChild(mail);
      }
      var done = button("Done", "btn btn--sm", function () {
        done.disabled = true;
        done.textContent = "Saving…";
        api("PATCH", "/admin/holds/" + encodeURIComponent(hold.reference), { status: "done" })
          .then(function () {
            hold.status = "done";
            renderHolds();
          })
          .catch(function (error) {
            done.disabled = false;
            done.textContent = "Done";
            if (!error.auth) setStatus("Couldn't mark it done: " + error.message, "error");
          });
      });
      done.setAttribute("aria-label", "Mark " + (hold.name || "request") + " done");
      actions.appendChild(done);
      card.appendChild(actions);
      el.holdList.appendChild(card);
    });
  }

  function renderList() {
    el.list.textContent = "";
    el.empty.hidden = !state.loaded || state.items.length !== 0 || !el.form.hidden;
    state.items.forEach(function (item) { el.list.appendChild(renderItem(item)); });
  }

  function renderItem(item) {
    var card = node("article", "sale-item");
    card.setAttribute("data-status", item.status || "available");

    var top = node("div", "sale-item__top");
    var thumb = node("div", "sale-item__thumb");
    var cover = photoUrl((item.photos || [])[0]);
    if (cover) {
      var img = node("img");
      img.src = cover;
      img.alt = "";
      img.loading = "lazy";
      img.width = 96;
      img.height = 96;
      thumb.appendChild(img);
    } else {
      thumb.appendChild(node("span", "", "No photo"));
    }
    top.appendChild(thumb);

    var info = node("div", "sale-item__info");
    info.appendChild(node("h3", "sale-item__title", item.title || "Untitled"));
    var meta = [formatPrice(item.price), item.platform, item.condition].filter(Boolean).join(" · ");
    info.appendChild(node("p", "sale-item__meta", meta));
    var count = (item.photos || []).length;
    info.appendChild(node("p", "sale-item__sub", count + (count === 1 ? " photo" : " photos")));
    top.appendChild(info);
    card.appendChild(top);

    card.appendChild(statusControl(item, card));

    var actions = node("div", "sale-item__actions");
    var edit = button("Edit", "btn btn-line btn--sm", function () { openForm(item); });
    edit.setAttribute("aria-label", "Edit " + (item.title || "listing"));
    var del = button("Delete", "btn btn-line btn--sm sale-danger", function () { confirmDelete(item, card, actions); });
    del.setAttribute("aria-label", "Delete " + (item.title || "listing"));
    actions.appendChild(edit);
    actions.appendChild(del);
    card.appendChild(actions);
    return card;
  }

  function statusControl(item, card) {
    var group = node("div", "seg");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Status for " + (item.title || "listing"));
    var buttons = {};
    var seq = 0;

    function paint(value) {
      Object.keys(buttons).forEach(function (key) {
        buttons[key].setAttribute("aria-pressed", key === value ? "true" : "false");
      });
      card.setAttribute("data-status", value);
    }

    STATUSES.forEach(function (pair) {
      var b = button(pair[1], "seg__btn", function () {
        if (item.status === pair[0]) return;
        var previous = item.status;
        var mine = ++seq;
        item.status = pair[0];
        paint(pair[0]);
        setStatus("");
        api("PATCH", "/admin/inventory/" + encodeURIComponent(item.id), { status: pair[0] })
          .then(function (result) {
            if (mine !== seq) return;
            if (result.item) Object.assign(item, result.item);
            paint(item.status);
          })
          .catch(function (error) {
            if (mine !== seq) return;
            item.status = previous;
            paint(previous);
            if (!error.auth) setStatus("Couldn't change “" + (item.title || "listing") + "” to " + pair[1] + ": " + error.message, "error");
          });
      });
      b.setAttribute("data-value", pair[0]);
      buttons[pair[0]] = b;
      group.appendChild(b);
    });
    paint(item.status || "available");
    return group;
  }

  function confirmDelete(item, card, actions) {
    actions.hidden = true;
    var box = node("div", "sale-confirm");
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-label", "Confirm delete");
    var q = node("p", "", "Delete “" + (item.title || "this listing") + "” and its photos? This can't be undone.");
    q.tabIndex = -1;
    box.appendChild(q);
    var row = node("div", "sale-item__actions");
    var yes = button("Yes, delete", "btn btn--sm sale-danger-solid");
    var no = button("Keep it", "btn btn-line btn--sm", function () {
      box.remove();
      actions.hidden = false;
      actions.querySelector("button").focus();
    });
    yes.addEventListener("click", function () {
      yes.disabled = true;
      no.disabled = true;
      yes.textContent = "Deleting…";
      api("DELETE", "/admin/inventory/" + encodeURIComponent(item.id))
        .then(function () {
          state.items = state.items.filter(function (i) { return i !== item; });
          renderList();
          setStatus("Deleted “" + (item.title || "listing") + "”.");
        })
        .catch(function (error) {
          yes.disabled = false;
          no.disabled = false;
          yes.textContent = "Yes, delete";
          if (!error.auth) setStatus("Couldn't delete: " + error.message, "error");
        });
    });
    row.appendChild(yes);
    row.appendChild(no);
    box.appendChild(row);
    card.appendChild(box);
    q.focus();
  }

  /* ---------- form ---------- */

  var F = el.form.elements;

  function openForm(item) {
    state.editing = item || null;
    clearPending();
    setFormError("");
    el.progress.textContent = "";
    el.formTitle.textContent = item ? "Edit listing" : "Add a console";
    F.title.value = item ? item.title || "" : "";
    F.platform.value = item ? item.platform || "" : "";
    F.condition.value = item ? item.condition || "" : "Refurbished";
    F.price.value = item && item.price != null ? String(item.price) : "";
    F.warrantyDays.value = item && item.warrantyDays != null ? String(item.warrantyDays) : "90";
    F.includes.value = item ? item.includes || "" : "";
    F.description.value = item ? item.description || "" : "";
    F.status.value = item ? item.status || "available" : "available";
    el.save.textContent = item ? "Save changes" : "Save listing";
    el.form.hidden = false;
    el.toolbar.hidden = true;
    el.list.hidden = true;
    el.empty.hidden = true;
    el.holds.hidden = true;
    setStatus("");
    renderGrid();
    window.scrollTo(0, el.form.getBoundingClientRect().top + window.pageYOffset - 16);
    el.formTitle.focus({ preventScroll: true });
  }

  function closeForm() {
    clearPending();
    state.editing = null;
    el.form.hidden = true;
    el.toolbar.hidden = false;
    el.list.hidden = false;
    if (state.loaded) render();
  }

  function clearPending() {
    state.pending.forEach(function (p) { URL.revokeObjectURL(p.url); });
    state.pending = [];
  }

  function photoCount() {
    return state.editing ? (state.editing.photos || []).length : state.pending.length;
  }

  function renderGrid() {
    el.grid.textContent = "";
    var editing = state.editing;
    var entries = editing
      ? (editing.photos || []).map(function (p) { return { url: photoUrl(p), key: photoKey(p) }; })
      : state.pending.map(function (p) { return { url: p.url, pending: p }; });

    entries.forEach(function (entry, index) {
      var li = node("li", "sale-tile");
      var img = node("img");
      img.src = entry.url;
      img.alt = "Photo " + (index + 1) + (index === 0 ? " (cover)" : "");
      li.appendChild(img);
      if (index === 0) li.appendChild(node("span", "sale-tile__badge", "Cover"));

      var bar = node("div", "sale-tile__bar");
      if (index > 0) {
        var cover = button("Make cover", "sale-tile__btn", function () { makeCover(index); });
        cover.setAttribute("aria-label", "Make photo " + (index + 1) + " the cover");
        bar.appendChild(cover);
      }
      var armed = false;
      var timer = 0;
      var remove = button("Remove", "sale-tile__btn sale-tile__btn--x", function () {
        if (!armed) {
          armed = true;
          remove.textContent = "Tap again";
          remove.classList.add("is-armed");
          timer = window.setTimeout(function () {
            armed = false;
            remove.textContent = "Remove";
            remove.classList.remove("is-armed");
          }, 3000);
          return;
        }
        window.clearTimeout(timer);
        removePhoto(index, entry, remove);
      });
      remove.setAttribute("aria-label", "Remove photo " + (index + 1));
      bar.appendChild(remove);
      li.appendChild(bar);
      el.grid.appendChild(li);
    });

    var n = entries.length;
    var full = n >= MAX_PHOTOS;
    el.pick.hidden = full || state.busy;
    el.files.forEach(function (input) { input.disabled = full || state.busy; });
    el.photoHint.textContent = full
      ? "8 of 8 photos. Remove one to add another."
      : (n ? n + " of 8 photos. The first is the cover." : "Up to 8. The first photo is the cover.") +
        (!state.editing && n ? " They upload when you tap Save." : "");
  }

  function makeCover(index) {
    if (state.busy) return;
    if (!state.editing) {
      var moved = state.pending.splice(index, 1)[0];
      state.pending.unshift(moved);
      renderGrid();
      return;
    }
    var item = state.editing;
    var keys = (item.photos || []).map(photoKey);
    var key = keys.splice(index, 1)[0];
    keys.unshift(key);
    var before = item.photos.slice();
    var after = before.slice();
    after.unshift(after.splice(index, 1)[0]);
    item.photos = after; // optimistic
    renderGrid();
    setBusy(true);
    el.progress.textContent = "Saving cover…";
    api("PATCH", "/admin/inventory/" + encodeURIComponent(item.id) + "/photos", { order: keys })
      .then(function (result) {
        if (result.item) Object.assign(item, result.item);
        el.progress.textContent = "Cover updated.";
      })
      .catch(function (error) {
        item.photos = before;
        el.progress.textContent = "";
        if (!error.auth) setFormError("Couldn't change the cover: " + error.message);
      })
      .then(function () { setBusy(false); renderGrid(); });
  }

  function removePhoto(index, entry, btn) {
    if (!state.editing) {
      var gone = state.pending.splice(index, 1)[0];
      if (gone) URL.revokeObjectURL(gone.url);
      renderGrid();
      return;
    }
    var item = state.editing;
    btn.disabled = true;
    btn.textContent = "Removing…";
    setBusy(true);
    api("DELETE", "/admin/inventory/" + encodeURIComponent(item.id) + "/photos/" + encodeURIComponent(entry.key))
      .then(function () {
        item.photos = (item.photos || []).filter(function (p) { return photoKey(p) !== entry.key; });
        el.progress.textContent = "Photo removed.";
      })
      .catch(function (error) {
        if (!error.auth) setFormError("Couldn't remove the photo: " + error.message);
      })
      .then(function () { setBusy(false); renderGrid(); });
  }

  function setBusy(on) {
    state.busy = on;
    el.save.disabled = on;
    el.cancel.disabled = on;
    Array.prototype.forEach.call(el.grid.querySelectorAll("button"), function (b) { b.disabled = on; });
    el.pick.hidden = on || photoCount() >= MAX_PHOTOS;
  }

  el.files.forEach(function (input) { input.addEventListener("change", onPhotosPicked); });
  function onPhotosPicked() {
    var input = this;
    var files = Array.prototype.slice.call(input.files || []);
    input.value = "";
    if (!files.length || state.busy) return;
    setFormError("");
    var room = MAX_PHOTOS - photoCount();
    var skipped = Math.max(0, files.length - room);
    files = files.slice(0, Math.max(0, room));
    var note = skipped ? "Only 8 photos per console, so " + skipped + (skipped === 1 ? " photo was" : " photos were") + " skipped." : "";

    if (!state.editing) {
      files.forEach(function (file) { state.pending.push({ file: file, url: URL.createObjectURL(file) }); });
      renderGrid();
      el.progress.textContent = note;
      return;
    }
    uploadAll(state.editing, files).then(function (failures) {
      if (note) setFormError((failures ? failures + " " : "") + note);
    });
  }

  /* Upload files one at a time. Resolves with an error message (or "") */
  function uploadAll(item, files) {
    if (!files.length) return Promise.resolve("");
    setBusy(true);
    var total = files.length;
    var done = 0;
    var errors = [];
    var chain = Promise.resolve();
    files.forEach(function (file, i) {
      chain = chain.then(function () {
        el.progress.textContent = "Uploading " + (i + 1) + " of " + total + "…";
        return preparePhoto(file)
          .then(function (photo) {
            return api("POST", "/admin/inventory/" + encodeURIComponent(item.id) + "/photos", photo);
          })
          .then(function (result) {
            done += 1;
            item.photos = (item.photos || []).concat(result.photo ? [result.photo] : []);
            renderGrid();
            setBusy(true);
          })
          .catch(function (error) {
            if (error.auth) throw error;
            errors.push("Photo " + (i + 1) + ": " + error.message);
          });
      });
    });
    return chain
      .catch(function () { errors.push("stopped"); })
      .then(function () {
        setBusy(false);
        renderGrid();
        if (!errors.length) {
          el.progress.textContent = total === 1 ? "Photo uploaded." : "All " + total + " photos uploaded.";
          return "";
        }
        el.progress.textContent = done + " of " + total + " photos uploaded.";
        var msg = errors[errors.length - 1] === "stopped" ? "" : errors.join(" ");
        if (msg) setFormError(msg + " Try adding " + (errors.length === 1 ? "it" : "them") + " again.");
        return msg;
      });
  }

  /* ---------- image resize ---------- */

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
      if (!canvas.toBlob) {
        resolve(null);
        return;
      }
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
          if (bitmap.close) bitmap.close();
          if (bitmap.cleanup) bitmap.cleanup();
          return blobToBase64(blob).then(function (data) {
            return { mime: blob.type === "image/webp" ? "image/webp" : "image/jpeg", data: data };
          });
        },
        function (error) {
          if (bitmap.close) bitmap.close();
          if (bitmap.cleanup) bitmap.cleanup();
          throw error;
        }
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

  /* ---------- save ---------- */

  function wholeNumber(value) {
    var cleaned = String(value || "").replace(/[$,\s]/g, "");
    if (!/^\d+$/.test(cleaned)) return null;
    return parseInt(cleaned, 10);
  }

  function readForm() {
    var title = F.title.value.trim();
    if (!title) return { error: "Add a title.", field: F.title };
    var price = wholeNumber(F.price.value);
    if (price === null) return { error: "Enter the price in whole dollars, like 349.", field: F.price };
    var warranty = F.warrantyDays.value.trim() === "" ? 0 : wholeNumber(F.warrantyDays.value);
    if (warranty === null) return { error: "Warranty must be a number of days (0 for none).", field: F.warrantyDays };
    return {
      data: {
        title: title,
        platform: F.platform.value.trim(),
        condition: F.condition.value.trim(),
        price: price,
        warrantyDays: warranty,
        includes: F.includes.value.trim(),
        description: F.description.value.trim(),
        status: F.status.value
      }
    };
  }

  function upsertLocal(item) {
    for (var i = 0; i < state.items.length; i += 1) {
      if (state.items[i].id === item.id) {
        state.items[i] = item;
        return;
      }
    }
    state.items.unshift(item);
  }

  el.form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (state.busy) return;
    setFormError("");
    Array.prototype.forEach.call(el.form.querySelectorAll(".has-error"), function (f) { f.classList.remove("has-error"); });
    var parsed = readForm();
    if (parsed.error) {
      parsed.field.closest(".field").classList.add("has-error");
      setFormError(parsed.error);
      parsed.field.focus();
      return;
    }

    var editing = state.editing;
    setBusy(true);
    el.save.textContent = "Saving…";
    var request = editing
      ? api("PATCH", "/admin/inventory/" + encodeURIComponent(editing.id), parsed.data)
      : api("POST", "/admin/inventory", parsed.data);

    request
      .then(function (result) {
        var item = result.item;
        if (editing) {
          Object.assign(editing, item);
          item = editing;
        } else {
          item.photos = item.photos || [];
        }
        upsertLocal(item);
        if (editing) return { item: item, msg: "" };

        // New listing: it now exists, so switch to editing it and upload the queued photos.
        var files = state.pending.map(function (p) { return p.file; });
        clearPending();
        state.editing = item;
        el.formTitle.textContent = "Edit listing";
        renderGrid();
        return uploadAll(item, files).then(function (msg) { return { item: item, msg: msg }; });
      })
      .then(function (outcome) {
        setBusy(false);
        el.save.textContent = "Save changes";
        if (outcome.msg) return; // keep the form open so the failed photos can be retried
        var title = outcome.item.title;
        closeForm();
        setStatus("Saved “" + title + "”.");
        el.status.scrollIntoView({ block: "nearest" });
      })
      .catch(function (error) {
        setBusy(false);
        el.save.textContent = state.editing ? "Save changes" : "Save listing";
        if (!error.auth) setFormError("Couldn't save: " + error.message);
      });
  });

  el.cancel.addEventListener("click", function () {
    closeForm();
    el.add.focus();
  });
  el.add.addEventListener("click", function () { openForm(null); });
  el.refresh.addEventListener("click", function () {
    setStatus("Refreshing…");
    loadInventory();
  });
})();
