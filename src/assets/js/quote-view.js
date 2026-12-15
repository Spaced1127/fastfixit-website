/* FastFixIt Electronics — customer quote page (quote.html#<token>).
   Loads the quote from the Worker, shows it, and lets the customer
   approve or decline. Everything from the API is rendered with textContent. */
(function () {
  "use strict";

  var root = document.querySelector("[data-qv]");
  if (!root) return;

  var config = window.FFI_CONFIG || {};
  var apiBase = String(config.apiBase || "").trim();
  if (!apiBase && config.formEndpoint) {
    try { apiBase = new URL(config.formEndpoint).origin; } catch (e) { apiBase = ""; }
  }
  apiBase = apiBase.replace(/\/+$/, "");

  var shopPhone = root.getAttribute("data-phone") || "";
  var shopPhoneLabel = root.getAttribute("data-phone-label") || shopPhone;
  var shopEmail = root.getAttribute("data-email") || "";

  function $(sel) { return root.querySelector(sel); }
  function all(sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }

  var el = {
    loading: $("[data-qv-loading]"),
    missing: $("[data-qv-missing]"),
    error: $("[data-qv-error]"),
    errorText: $("[data-qv-error-text]"),
    retry: $("[data-qv-retry]"),
    doc: $("[data-qv-doc]"),
    number: $("[data-qv-number]"),
    date: $("[data-qv-date]"),
    status: $("[data-qv-status]"),
    banner: $("[data-qv-banner]"),
    customer: $("[data-qv-customer]"),
    device: $("[data-qv-device]"),
    deviceRow: $("[data-qv-device-row]"),
    serial: $("[data-qv-serial]"),
    serialRow: $("[data-qv-serial-row]"),
    findingsSec: $("[data-qv-findings-sec]"),
    findings: $("[data-qv-findings]"),
    items: $("[data-qv-items]"),
    totals: $("[data-qv-totals]"),
    turn: $("[data-qv-turn]"),
    turnRow: $("[data-qv-turn-row]"),
    warranty: $("[data-qv-warranty]"),
    valid: $("[data-qv-valid]"),
    validRow: $("[data-qv-valid-row]"),
    notesSec: $("[data-qv-notes-sec]"),
    notes: $("[data-qv-notes]"),
    answer: $("[data-qv-answer]"),
    choose: $("[data-qv-choose]"),
    confirmApprove: $("[data-qv-confirm-approve]"),
    confirmText: $("[data-qv-confirm-text]"),
    confirmDecline: $("[data-qv-confirm-decline]"),
    note: root.querySelector("#qv-note"),
    answerErr: $("[data-qv-answer-err]"),
    done: $("[data-qv-done]"),
    doneTitle: $("[data-qv-done-title]"),
    doneText: $("[data-qv-done-text]"),
    doneNote: $("[data-qv-done-note]")
  };

  var token = "";
  var quote = null;
  var busy = false;

  var KIND = { labor: "Labor", part: "Part", other: "" };
  var STATUS = { sent: "Waiting for your answer", approved: "Approved", declined: "Declined", expired: "Expired" };

  function node(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function money(n) {
    var v = Number(n) || 0;
    return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }

  function longDate(value) {
    if (!value) return "";
    try {
      return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(new Date(value));
    } catch (e) { return String(value); }
  }

  function contactLinks(container, subject) {
    container.textContent = "";
    var body = quote ? "Hi, it's about quote " + quote.number + ". " : "Hi, it's about my repair quote. ";
    if (shopPhone) {
      var sms = node("a", "btn btn--sm", "Text me");
      sms.href = "sms:" + shopPhone + "?&body=" + encodeURIComponent(body);
      container.appendChild(sms);
    }
    if (shopEmail) {
      var mail = node("a", "btn btn-line btn--sm", "Email me");
      mail.href = "mailto:" + shopEmail + "?subject=" + encodeURIComponent(subject || (quote ? "Quote " + quote.number : "My repair quote")) +
        "&body=" + encodeURIComponent(body);
      container.appendChild(mail);
    }
  }

  function inlineContact(container) {
    container.textContent = "";
    var body = quote ? "Hi, it's about quote " + quote.number + ". " : "";
    if (shopPhone) {
      var sms = node("a", "", "Text " + shopPhoneLabel);
      sms.href = "sms:" + shopPhone + "?&body=" + encodeURIComponent(body);
      container.appendChild(sms);
    }
    if (shopPhone && shopEmail) container.appendChild(document.createTextNode(" or email "));
    if (shopEmail) {
      var mail = node("a", "", shopEmail);
      mail.href = "mailto:" + shopEmail + "?subject=" + encodeURIComponent(quote ? "Quote " + quote.number : "My repair quote");
      container.appendChild(mail);
    }
    container.appendChild(document.createTextNode("."));
  }

  function show(which) {
    el.loading.hidden = which !== "loading";
    el.missing.hidden = which !== "missing";
    el.error.hidden = which !== "error";
    el.doc.hidden = which !== "doc";
    if (which === "missing") contactLinks($("[data-qv-contact]"), "My repair quote link");
  }

  function readToken() {
    var t = String(location.hash || "").replace(/^#/, "").trim();
    return /^[a-z0-9]{32}$/.test(t) ? t : "";
  }

  function load() {
    token = readToken();
    if (!token) { show("missing"); return; }
    if (!apiBase) { el.errorText.textContent = "This page isn't set up yet."; show("error"); return; }
    show("loading");
    fetch(apiBase + "/quotes/" + token, { headers: { Accept: "application/json" }, cache: "no-store" })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          if (res.status === 404) { show("missing"); return; }
          if (!res.ok || !body || !body.ok || !body.quote) throw new Error("bad");
          quote = body.quote;
          render();
        });
      })
      .catch(function () {
        el.errorText.textContent = "Check your connection and try again.";
        show("error");
      });
  }

  function render() {
    var q = quote;
    document.title = "Quote " + q.number + " | FastFixIt Electronics";
    el.number.textContent = "Quote " + q.number;
    el.date.textContent = longDate(q.sentAt || q.createdAt);
    el.customer.textContent = q.customerName || "—";
    el.device.textContent = q.device || "";
    el.deviceRow.hidden = !q.device;
    el.serial.textContent = q.serial || "";
    el.serialRow.hidden = !q.serial;
    el.findings.textContent = q.findings || "";
    el.findingsSec.hidden = !q.findings;

    el.items.textContent = "";
    (q.items || []).forEach(function (it) {
      var tr = node("tr");
      var td = node("td", "qv-item");
      td.appendChild(node("span", "qv-item__label", it.label));
      if (KIND[it.kind]) td.appendChild(node("span", "qv-item__kind", KIND[it.kind]));
      // Narrow screens hide the Qty/Price columns and show this line instead.
      var sub = [KIND[it.kind], it.qty > 1 ? it.qty + " × " + money(it.price) : ""].filter(Boolean).join(" · ");
      if (sub) td.appendChild(node("span", "qv-item__sub", sub));
      tr.appendChild(td);
      var qty = node("td", "qv-num", String(it.qty));
      qty.setAttribute("data-label", "Qty");
      tr.appendChild(qty);
      var price = node("td", "qv-num", money(it.price));
      price.setAttribute("data-label", "Price");
      tr.appendChild(price);
      tr.appendChild(node("td", "qv-num qv-amt", money(it.qty * it.price)));
      el.items.appendChild(tr);
    });

    el.totals.textContent = "";
    function row(label, value, cls) {
      var tr = node("tr", cls || "");
      var th = node("th", "", label);
      th.scope = "row";
      th.colSpan = 3;
      tr.appendChild(th);
      tr.appendChild(node("td", "qv-num", value));
      el.totals.appendChild(tr);
    }
    row("Subtotal", money(q.subtotal));
    if (q.taxRate) row("Tax (" + q.taxRate + "%)", money(q.tax));
    if (q.shipping) row("Return shipping", money(q.shipping));
    row("Total", money(q.total), "qv-total");

    el.turn.textContent = q.turnaround || "";
    el.turnRow.hidden = !q.turnaround;
    el.warranty.textContent = q.warrantyDays ? q.warrantyDays + " days on the repair" : "No warranty on this repair";
    el.valid.textContent = longDate(q.expiresAt);
    el.validRow.hidden = !q.expiresAt;
    el.notes.textContent = q.notes || "";
    el.notesSec.hidden = !q.notes;

    inlineContact($("[data-qv-contact-inline]"));
    renderState();
    show("doc");
  }

  function renderState() {
    var q = quote;
    var s = q.status;
    el.status.hidden = !STATUS[s];
    el.status.textContent = STATUS[s] || "";
    el.status.setAttribute("data-status", s);
    el.answer.hidden = s !== "sent";
    el.banner.hidden = true;
    el.done.hidden = true;
    resetChoice();

    if (s === "expired") {
      el.banner.hidden = false;
      el.banner.setAttribute("data-kind", "expired");
      el.banner.textContent = "";
      el.banner.appendChild(node("p", "qv-banner__title", "This quote expired on " + longDate(q.expiresAt) + "."));
      el.banner.appendChild(node("p", "", "Prices on parts change, so text me and I'll send you a fresh one."));
      var links = node("div", "qv-btnrow");
      contactLinks(links, "Fresh quote for " + q.number);
      el.banner.appendChild(links);
    } else if (s === "approved" || s === "declined") {
      showDone(s, q.customerNote, false);
    }
  }

  function showDone(s, note, justNow) {
    el.answer.hidden = true;
    el.done.hidden = false;
    el.done.setAttribute("data-status", s);
    if (s === "approved") {
      el.doneTitle.textContent = justNow ? "Got it — thank you!" : "You approved this quote";
      el.doneText.textContent = (justNow ? "" : (quote.respondedAt ? "Approved " + longDate(quote.respondedAt) + ". " : "")) +
        "I'll text you when it's ready to drop off, or when the repair starts if I already have it.";
    } else {
      el.doneTitle.textContent = justNow ? "Got it — thanks for letting me know" : "You declined this quote";
      el.doneText.textContent = (justNow ? "" : (quote.respondedAt ? "Declined " + longDate(quote.respondedAt) + ". " : "")) +
        "No problem. I'll text you about getting your device back. Changed your mind? Just text me.";
    }
    el.doneNote.hidden = !note;
    el.doneNote.textContent = note ? "Your note: “" + note + "”" : "";
    if (justNow) el.done.focus();
  }

  function resetChoice() {
    el.choose.hidden = false;
    el.confirmApprove.hidden = true;
    el.confirmDecline.hidden = true;
    el.answerErr.hidden = true;
  }

  function setErr(msg) {
    el.answerErr.textContent = msg || "";
    el.answerErr.hidden = !msg;
  }

  function respond(decision) {
    if (busy) return;
    busy = true;
    setErr("");
    var buttons = all("[data-qv-answer] button");
    buttons.forEach(function (b) { b.disabled = true; });
    var active = decision === "approve" ? $("[data-qv-approve-yes]") : $("[data-qv-decline-yes]");
    var label = active.textContent;
    active.textContent = "Sending…";
    var note = decision === "decline" ? el.note.value.trim().slice(0, 500) : "";
    fetch(apiBase + "/quotes/" + token + "/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ decision: decision, note: note })
    })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          if (res.ok && body && body.ok && body.quote) {
            quote = body.quote;
            el.status.textContent = STATUS[quote.status] || "";
            el.status.setAttribute("data-status", quote.status);
            showDone(quote.status, quote.customerNote, true);
            return;
          }
          if (res.status === 409 && body && body.quote) {
            quote = body.quote;
            renderState();
            return;
          }
          if (res.status === 404) { show("missing"); return; }
          throw new Error((body && body.error) || "Something went wrong. Try again, or text me.");
        });
      })
      .catch(function (error) {
        setErr(error && error.message && error.message !== "Failed to fetch" ? error.message : "Couldn't send your answer. Check your connection and try again.");
      })
      .then(function () {
        busy = false;
        buttons.forEach(function (b) { b.disabled = false; });
        active.textContent = label;
      });
  }

  $("[data-qv-approve]").addEventListener("click", function () {
    el.choose.hidden = true;
    el.confirmApprove.hidden = false;
    el.confirmText.textContent = "Approve " + money(quote.total) + "?";
    el.confirmText.focus();
  });
  $("[data-qv-decline]").addEventListener("click", function () {
    el.choose.hidden = true;
    el.confirmDecline.hidden = false;
    el.note.focus();
  });
  all("[data-qv-back]").forEach(function (b) {
    b.addEventListener("click", function () {
      resetChoice();
      $("[data-qv-approve]").focus();
    });
  });
  $("[data-qv-approve-yes]").addEventListener("click", function () { respond("approve"); });
  $("[data-qv-decline-yes]").addEventListener("click", function () { respond("decline"); });
  $("[data-qv-print]").addEventListener("click", function () { window.print(); });
  el.retry.addEventListener("click", load);
  window.addEventListener("hashchange", load);

  load();
})();
