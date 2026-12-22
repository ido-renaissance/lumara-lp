/* Lumara /apply: one-question-per-screen pre-IPO funnel [2026-12-22]. Built on the same rails as assets/quiz.js:
   - qualified answers + contact -> comms worker /preipo/quiz (comms.preipo_event 'quiz_submit', source "lumara_apply")
   - time picker + booking -> lumara-booking Worker -> Collins Booking API (same Collins calendar as the AIM bot / quiz)
   - Meta: PageView (page), ViewContent (load), Lead (qualified submit, once, eventID shared with the server record),
     Schedule (booking, once, own eventID). Pixels are inited in the page; off lumaralp.com nothing is sent to Meta,
     the worker or Collins, and the picker uses sample times (no real booking is possible from a preview host). */
(function () {
  "use strict";
  var LIVE_HOSTS = { "lumaralp.com": 1, "www.lumaralp.com": 1 };
  var LIVE = !!LIVE_HOSTS[location.hostname] || window.LUMARA_APPLY_FORCE_LIVE === true;
  var STORE = "https://comms-orchestration.renaissance-84e.workers.dev/preipo/quiz";
  var BOOKED = "https://comms-orchestration.renaissance-84e.workers.dev/preipo/booked-beacon";
  var BOOKING_API = "https://lumara-booking.renaissance-84e.workers.dev";
  var CALENDLY = "https://calendly.com/d/cyt6-fj4-nj7/discovery-call-with-collins-investment-partners";
  var Q = new URLSearchParams(location.search), UTM = {};
  Q.forEach(function (v, k) { if (/^utm_(source|medium|campaign|content|term|id)$/.test(k) || k === "fbclid") UTM[k] = v; });
  var A = { acc: "", inv: "" }, lead = null, eventID = uuid(), step = 1, picked = null, byDay = {}, order = [], booked = false;
  var $ = function (id) { return document.getElementById(id); };

  function uuid() { return window.crypto && crypto.randomUUID ? crypto.randomUUID() : "la-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12); }
  function cookie(n) { var m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)")); return m ? decodeURIComponent(m[1]) : ""; }
  function post(url, obj) {
    if (!LIVE) { if (window.console) console.info("[lumara-apply] preview, not sent:", url.split("/").pop(), obj); return; }
    var body = JSON.stringify(obj);
    try { fetch(url, { method: "POST", body: body, keepalive: true, mode: "no-cors", headers: { "Content-Type": "text/plain" } })
      .catch(function () { try { navigator.sendBeacon(url, new Blob([body], { type: "text/plain" })); } catch (e) {} }); }
    catch (e) { try { navigator.sendBeacon(url, new Blob([body], { type: "text/plain" })); } catch (e2) {} }
  }
  function fb(ev, data, id) {
    if (LIVE && typeof window.fbq === "function") window.fbq("track", ev, data || {}, id ? { eventID: id } : undefined);
    else if (window.console) console.info("[lumara-apply] preview, Meta " + ev + " not sent", data || {}, id || "");
  }
  function base(extra) {
    var o = { source: "lumara_apply", event_id: eventID, event_source_url: location.href, fbp: cookie("_fbp"), fbc: cookie("_fbc"),
              fbclid: Q.get("fbclid") || "", landing_path: location.pathname, referer: document.referrer, ts: Date.now() };
    for (var k in UTM) o[k] = UTM[k];
    for (var j in extra) o[j] = extra[j];
    return o;
  }
  function phoneE164(raw) {
    var s = String(raw || "").trim(), d = s.replace(/\D/g, "");
    if (s.charAt(0) === "+") return d.length >= 8 && d.length <= 15 ? "+" + d : "";
    if (d.length === 10) return "+1" + d;
    if (d.length === 11 && d.charAt(0) === "1") return "+" + d;
    return "";
  }
  function esc(x) { return String(x).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function show(n) {
    ["s1", "s2", "s3", "s4", "sNo", "sDone"].forEach(function (id) { $(id).hidden = true; });
    var map = { 1: "s1", 2: "s2", 3: "s3", 4: "s4", no: "sNo", done: "sDone" };
    $(map[n]).hidden = false; step = n;
    var num = typeof n === "number";
    $("prog").hidden = !num; if (num) { $("pn").textContent = "Step " + n + " of 4"; $("prog").querySelectorAll(".pips i").forEach(function (p, i) { p.className = i < n ? "on" : ""; }); }
    $("back").hidden = !(n === 2 || n === 3);
    var c = $("apply"); if (c.getBoundingClientRect().top < 0 || n === 4) c.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ---- step 1 / 2: qualify ---- */
  function notQualified(reason) {
    $("noP").textContent = reason === "acc"
      ? "Our opportunities are open to accredited investors only, so we can't set up a call right now."
      : "Our minimum is $25,000, so we can't set up a call right now.";
    show("no");
    /* stored + flagged, no contact details collected */
    post(STORE, base({ qualified: false, not_qualified_reason: reason === "acc" ? "not_accredited" : "under_minimum",
                       accredited: A.acc, invest: A.inv === "yes" ? "25-50k" : "lt-25k" }));
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-a]"); if (!b) return;
    var k = b.getAttribute("data-a"), v = b.getAttribute("data-v");
    if (k === "acc") { A.acc = v; if (v === "no") { notQualified("acc"); return; } show(2); }
    if (k === "inv") { A.inv = v; if (v === "no") { notQualified("inv"); return; } show(3); setTimeout(function () { $("f-name").focus({ preventScroll: true }); }, 50); }
  });
  $("back").addEventListener("click", function () { show(step === 3 ? 2 : 1); });

  /* ---- step 3: contact -> Lead ---- */
  var form = $("s3");
  function setErr(n, m) { form.querySelector('[data-err="' + n + '"]').textContent = m || ""; var f = form.elements[n]; if (f) f.setAttribute("aria-invalid", m ? "true" : "false"); return !m; }
  form.addEventListener("input", function (e) { if (e.target.name) setErr(e.target.name, ""); });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (form.getAttribute("data-sent")) return;
    var name = form.elements.name.value.trim().replace(/\s+/g, " "), email = form.elements.email.value.trim().toLowerCase(), phone = phoneE164(form.elements.phone.value);
    var ok1 = setErr("name", name.length < 2 ? "Please enter your full name." : ""),
        ok2 = setErr("email", /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? "" : "Please enter a valid email."),
        ok3 = setErr("phone", phone ? "" : "Please enter a valid mobile number.");
    if (!(ok1 && ok2 && ok3)) { var bad = !ok1 ? "name" : !ok2 ? "email" : "phone"; form.elements[bad].focus(); return; }
    if (form.elements.website.value) return;   /* honeypot */
    form.setAttribute("data-sent", "1");
    lead = { name: name, email: email, phone: phone };
    fb("Lead", { content_name: "Lumara apply", accredited: "yes", invest_range: "25-50k" }, eventID);
    post(STORE, base({ qualified: true, name: name, email: email, phone: phone, accredited: "yes", invest: "25-50k" }));
    show(4); loadSlots();
  });

  /* ---- step 4: times (Collins via lumara-booking Worker) ---- */
  function mockSlots() {   /* preview only: every 30 min, 10:00-16:30 ET (15:00-21:30 UTC in winter), weekdays, ~3 weeks, some gaps */
    var out = [], d = new Date(); d.setUTCHours(0, 0, 0, 0);
    for (var i = 1; i < 24; i++) {
      var x = new Date(d.getTime() + i * 864e5), w = x.getUTCDay(); if (w === 0 || w === 6 || i % 5 === 0) continue;
      for (var m = 15 * 60; m < 22 * 60; m += 30) { if ((i + m / 30) % 7 === 0) continue; out.push({ iso: new Date(x.getTime() + m * 6e4).toISOString() }); }
    }
    return out;
  }
  function api(path, opts, ms) {
    if (!LIVE) return new Promise(function (res) { setTimeout(function () {
      if (path.indexOf("slots") !== -1) res({ ok: true, slots: mockSlots() });
      else res({ ok: true, outcome: "booked", mock: true, start_iso: JSON.parse(opts.body).start_iso });
    }, 350); });
    var ctl = window.AbortController ? new AbortController() : null, t = ctl ? setTimeout(function () { ctl.abort(); }, ms) : 0, o = opts || {};
    o.mode = "cors"; o.credentials = "omit"; if (ctl) o.signal = ctl.signal;
    return fetch(BOOKING_API + path, o).then(function (r) { return r.json().catch(function () { return { ok: false, outcome: "failed" }; }); })
      .catch(function () { return { ok: false, outcome: "failed" }; }).then(function (j) { clearTimeout(t); return j || { ok: false, outcome: "failed" }; });
  }
  /* zones: show the visitor's own zone (auto-detected) with a switch to Eastern Time; the zone is always named */
  var myTz = "America/New_York";
  try { myTz = Intl.DateTimeFormat().resolvedOptions().timeZone || myTz; } catch (e) {}
  var ET = "America/New_York", tz = myTz, ym = null;
  function tzLabel(z) {
    function part(t) { try { var p = new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: t }).formatToParts(new Date()).filter(function (x) { return x.type === "timeZoneName"; }); return p.length ? p[0].value : ""; } catch (e) { return ""; } }
    var l = part("longGeneric"), sh = part("shortGeneric");
    if (z === ET) return "Eastern Time (ET)";
    if (!l) l = part("long");
    return sh && sh !== l && sh.indexOf("GMT") !== 0 ? l + " (" + sh + ")" : (l || z.replace(/_/g, " "));
  }
  var etLabel = "Eastern Time (ET)", sameAsET = (function () { try { var a = new Date(), f = function (z) { return new Intl.DateTimeFormat("en-US", { timeZone: z, hour: "numeric", hourCycle: "h23", day: "numeric" }).format(a); }; return f(myTz) === f(ET) && f(myTz) === f(ET); } catch (e) { return false; } })();
  function fmt(opts, z) { opts.timeZone = z || tz; return new Intl.DateTimeFormat("en-US", opts); }
  function ymd(iso) { var p = fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso)), o = {}; p.forEach(function (x) { o[x.type] = x.value; }); return o.year + "-" + o.month + "-" + o.day; }
  function paintTz() {
    $("tz").innerHTML = "Times shown in <b>" + esc(tzLabel(tz)) + "</b>";
    var seg = $("seg");
    if (sameAsET) { seg.hidden = true; return; }
    seg.hidden = false;
    seg.innerHTML = '<button type="button" data-z="' + esc(myTz) + '" aria-pressed="' + (tz === myTz) + '">My time</button><button type="button" data-z="' + ET + '" aria-pressed="' + (tz === ET) + '">Eastern Time</button>';
  }
  $("seg").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    tz = b.getAttribute("data-z"); paintTz(); regroup(picked ? ymd(picked) : null);
  });
  var allSlots = [], selDay = null;
  function regroup(keep) {
    byDay = {}; order = [];
    allSlots.forEach(function (s) { var k = ymd(s.iso); if (!byDay[k]) { byDay[k] = []; order.push(k); } byDay[k].push(s); });
    order.sort(); var k = keep && byDay[keep] ? keep : order[0];
    var prev = picked; picked = null; $("go").disabled = true; $("go").textContent = "Confirm my time";
    ym = k.slice(0, 7); drawCal(); selectDay(k);
    if (prev && keep === k) { var b = $("times").querySelector('[data-iso="' + prev + '"]'); if (b) b.click(); }
  }
  function drawCal() {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7), first = new Date(Date.UTC(y, m - 1, 1)), dow = first.getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    $("mon").textContent = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(first);
    var months = {}; order.forEach(function (k) { months[k.slice(0, 7)] = 1; }); var ms = Object.keys(months).sort(), ix = ms.indexOf(ym);
    $("prev").disabled = ix <= 0; $("next").disabled = ix >= ms.length - 1;
    var h = ""; for (var i = 0; i < dow; i++) h += "<i></i>";
    for (var d = 1; d <= days; d++) {
      var k = ym + "-" + (d < 10 ? "0" : "") + d;
      h += byDay[k] ? '<button type="button" data-k="' + k + '" aria-pressed="' + (k === selDay) + '" aria-label="' + esc(new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(k + "T12:00:00Z"))) + ', ' + byDay[k].length + ' times">' + d + "</button>"
                      : '<i class="x">' + d + "</i>";
    }
    $("dg").innerHTML = h;
  }
  function selectDay(k) {
    selDay = k; picked = null; $("go").disabled = true; $("go").textContent = "Confirm my time";
    $("dg").querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-k") === k ? "true" : "false"); });
    $("when").hidden = false; $("when").textContent = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(k + "T12:00:00Z")) + " · " + byDay[k].length + " times";
    $("times").innerHTML = byDay[k].map(function (s) { return '<button type="button" aria-pressed="false" data-iso="' + esc(s.iso) + '">' + esc(fmt({ hour: "numeric", minute: "2-digit" }).format(new Date(s.iso))) + "</button>"; }).join("");
  }
  var fFullTz = function (iso) { return fmt({ weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) + " " + tzLabel(tz); };
  $("dg").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) selectDay(b.getAttribute("data-k")); });
  $("prev").addEventListener("click", function () { var d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 2, 1)); ym = d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2); drawCal(); });
  $("next").addEventListener("click", function () { var d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)); ym = d.getUTCFullYear() + "-" + ("0" + (d.getUTCMonth() + 1)).slice(-2); drawCal(); });
  function fallback() {
    var u = CALENDLY + "?hide_gdpr_banner=1&name=" + encodeURIComponent(lead.name) + "&email=" + encodeURIComponent(lead.email) + "&a1=Yes&a3=" + encodeURIComponent(lead.phone);
    for (var k in UTM) if (k.indexOf("utm_") === 0) u += "&" + k + "=" + encodeURIComponent(UTM[k]);
    $("cal").hidden = true; $("times").innerHTML = ""; $("when").hidden = true; $("go").hidden = true; $("tz").parentNode.hidden = true;
    $("msg").innerHTML = 'We could not load times just now. <a href="' + esc(u) + '">Open the calendar to pick a time</a>.';
  }
  function loadSlots(note) {
    paintTz(); $("msg").textContent = note || "Loading open times..."; $("go").disabled = true; $("times").innerHTML = ""; $("cal").hidden = true;
    api("/lumara/collins/slots", { method: "GET" }, 30000).then(function (j) {
      if (!j.ok || !j.slots || !j.slots.length) { fallback(); return; }
      allSlots = j.slots; $("cal").hidden = false; $("msg").textContent = note || "Choose a highlighted day, then a time."; regroup(null);
    });
  }
  $("times").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    $("times").querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
    picked = b.getAttribute("data-iso"); $("go").disabled = false; $("msg").textContent = "";
    $("go").textContent = "Confirm " + fmt({ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(picked)).replace(",", "") + " " + tzLabel(tz).replace(/.*\((.*)\)/, "$1");
  });
  $("go").addEventListener("click", function () {
    if (!picked || $("go").disabled || booked) return;
    var go = $("go"); go.disabled = true; go.textContent = "Booking..."; $("msg").textContent = "";
    api("/lumara/collins/book", { method: "POST", headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ event_id: eventID, name: lead.name, email: lead.email, phone: lead.phone, accredited: "yes", invest: "25-50k",
                             start_iso: picked, website: "", utm: UTM, fbclid: Q.get("fbclid") || "" }) }, 45000).then(function (j) {
      if (j.outcome === "booked") { done(j); return; }
      if (j.outcome === "slot_taken") { go.textContent = "Confirm my time"; loadSlots("That time was just taken. Please pick another."); return; }
      if (j.outcome === "unknown") { $("doneP").textContent = "We are confirming your time. Please check your email for a confirmation from Collins Investment Partners. If none arrives within an hour, we will call you."; $("sDone").querySelector(".q").textContent = "Almost done"; show("done"); return; }
      fallback();
    });
  });
  function done(j) {
    booked = true;
    var sid = "sch-" + eventID, when = j.start_iso ? fFullTz(j.start_iso) : "";
    fb("Schedule", { content_name: "Lumara discovery call" }, sid);
    post(BOOKED, { invitee_email: lead.email, quiz_event_id: eventID, source: "lumara_apply", booking: "collins_api", start_iso: j.start_iso || "" });
    $("doneP").innerHTML = (when ? "<b>" + esc(when) + "</b><br>" : "") + "An advisor from Collins Investment Partners will call you at the number you gave. A confirmation email is on its way." + (j.mock ? "<br><br><i>Preview only: nothing was booked.</i>" : "");
    show("done");
    if (LIVE) setTimeout(function () { location.href = "/confirmation-page/?sch=1"; }, 1800);
  }

  /* ---- load ---- */
  if (!LIVE) $("pv").hidden = false;
  fb("ViewContent", { content_name: "Lumara apply", content_category: "pre-IPO" });
  post(STORE.replace("/quiz", "/visit"), base({ kind: "apply_view" }));
  window.__lumaraApply = { phoneE164: phoneE164 };
})();
