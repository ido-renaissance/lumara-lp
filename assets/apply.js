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
  var invAt = 0, finished = false, started = false, A = { acc: "", inv: "" }, lead = null, eventID = uuid(), step = 1, picked = null, byDay = {}, order = [], booked = false;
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
    if ((LIVE || Q.get("pixeltest") === "1") && typeof window.fbq === "function") window.fbq("track", ev, data || {}, id ? { eventID: id } : undefined);
    else if (window.console) console.info("[lumara-apply] preview, Meta " + ev + " not sent", data || {}, id || "");
  }
  /* Server-side Meta events (Conversions API) [2026-12-24]: the lumara-booking Worker holds the token, hashes the user data and sends them
     (capi/lead-capi.mjs). Same event_id as the browser pixel event, so Meta dedupes the two. */
  var CAPI_URL = window.LUMARA_CAPI_URL !== undefined ? window.LUMARA_CAPI_URL : BOOKING_API + "/lumara/capi";
  function capi(name, id, user, custom) {
    if (!CAPI_URL || !LIVE) return;
    post(CAPI_URL, { event_name: name, event_id: id, event_time: Math.floor(Date.now() / 1000), event_source_url: location.href, action_source: "website",
                     fbp: cookie("_fbp"), fbc: cookie("_fbc"), fbclid: Q.get("fbclid") || "", user: user || {}, custom: custom || {} });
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
    ["s1", "s2", "s3", "s4", "s5", "sNo", "sDone"].forEach(function (id) { $(id).hidden = true; });
    var map = { 1: "s1", 2: "s2", 3: "s3", 4: "s4", 5: "s5", no: "sNo", done: "sDone" };
    $(map[n]).hidden = false; step = n; if (n === "done" || n === "no") { finished = true; var st0 = $("sticky"); if (st0) st0.classList.remove("on"); }
    var num = typeof n === "number";
    $("prog").hidden = !num; if (num) { $("pn").textContent = "Step " + n + " of 5"; $("prog").querySelectorAll(".pips i").forEach(function (p, i) { p.className = i < n ? "on" : ""; }); }
    $("back").hidden = !(n === 2 || n === 3);
    if (started) $("apply").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ---- step 1 / 2: qualify ---- */
  function notQualified(reason) {
    $("noP").textContent = reason === "acc"
      ? "Our opportunities are open to accredited investors only, so we are not able to set up a call right now."
      : "Our minimum is $25,000, so we are not able to set up a call right now.";
    show("no");
    /* stored + flagged, no contact details collected */
    post(STORE, base({ qualified: false, not_qualified_reason: reason === "acc" ? "not_accredited" : "under_minimum",
                       accredited: A.acc, invest: A.inv && A.inv !== "no" ? A.inv : "lt-25k" }));
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-a]"); if (!b) return;
    var k = b.getAttribute("data-a"), v = b.getAttribute("data-v");
    if (k === "acc") { A.acc = v; if (v === "no") { notQualified("acc"); return; } invAt = Date.now() + 400; show(2); }
    if (k === "inv") { if (Date.now() < invAt) return; /* a double tap on "Yes" must not pick an amount */ A.inv = v; if (v === "no") { notQualified("inv"); return; } show(3); setTimeout(function () { $("f-name").focus({ preventScroll: true }); }, 50); }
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
    if (form.getAttribute("data-checking")) return;
    /* [2026-12-30] the number gets a real check before anything is booked on it (Worker /lumara/phone/check: US format, area code,
       numbers we know don't work, line type). A failed number is never booked: the lead types another one or continues by email.
       The check failing to answer never blocks (fail open). */
    form.setAttribute("data-checking", "1"); var sb = form.querySelector('button[type="submit"]'), sbt = sb ? sb.textContent : "";
    if (sb) { sb.disabled = true; sb.textContent = "Checking..."; }
    phoneCheck(phone, email).then(function (v) {
      form.removeAttribute("data-checking"); if (sb) { sb.disabled = false; sb.textContent = sbt; }
      if (v && v.ok === false) { phoneFailed(name, email, phone, v); return; }
      contactDone(name, email, phone, v && v.verdict ? v.verdict : "");
    });
  });
  function phoneCheck(phone, email) {
    if (!LIVE) return Promise.resolve({ ok: true, verdict: "preview" });
    return api("/lumara/phone/check", { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ phone: phone, email: email }) }, 8000)
      .then(function (j) { return j && j.ok === false && j.verdict ? j : { ok: true, verdict: (j && j.verdict) || "unknown" }; });
  }
  var failedPhone = null, alt = null;
  function phoneFailed(name, email, phone, v) {
    failedPhone = { name: name, email: email, phone: phone, verdict: v.verdict };
    setErr("phone", v.message || "Please enter a mobile number that works."); form.elements.phone.focus();
    if (!alt) {
      alt = document.createElement("p"); alt.className = "msg"; alt.style.marginTop = "6px";
      alt.innerHTML = 'No other number? <a href="#" id="byEmail">Continue by email instead</a>';
      form.querySelector('[data-err="phone"]').parentNode.appendChild(alt);
      alt.querySelector("a").addEventListener("click", function (e) { e.preventDefault(); if (failedPhone) emailInstead(); });
    }
    alt.hidden = false;
  }
  function contactDone(name, email, phone, verdict) {
    if (alt) alt.hidden = true; failedPhone = null;
    form.setAttribute("data-sent", "1");
    lead = { name: name, email: email, phone: phone };
    var ld = { content_name: "Lumara apply", accredited: "yes", invest_range: A.inv };
    fb("Lead", ld, eventID);
    capi("Lead", eventID, lead, ld);
    post(STORE, base({ qualified: true, name: name, email: email, phone: phone, accredited: "yes", invest: A.inv, phone_check: verdict }));
    show(4);
  }
  /* no phone call on a failed number: we keep the answers and set the call up by email (the no-book email follow-up) */
  function emailInstead() {
    var x = failedPhone; failedPhone = null; form.setAttribute("data-sent", "1");
    lead = { name: x.name, email: x.email, phone: x.phone };
    var ld = { content_name: "Lumara apply", accredited: "yes", invest_range: A.inv };
    fb("Lead", ld, eventID);
    capi("Lead", eventID, lead, ld);
    post(STORE, base({ qualified: true, name: x.name, email: x.email, phone: x.phone, accredited: "yes", invest: A.inv, phone_check: x.verdict, contact_pref: "email" }));
    $("sDone").querySelector(".q").textContent = "Thank you"; $("doneWhen").textContent = "";
    $("doneWho").textContent = "We will email you at " + x.email + " to set up your call with an advisor from Collins Investment Partners.";
    $("sDone").querySelector(".next").style.display = "none"; $("gcal").parentNode.style.display = "none"; show("done");
  }
  /* a lead who leaves after a failed number is still kept (as before the check), flagged, without a Lead event */
  addEventListener("pagehide", function () {
    if (!failedPhone) return; var x = failedPhone; failedPhone = null;
    post(STORE, base({ qualified: true, name: x.name, email: x.email, phone: x.phone, accredited: "yes", invest: A.inv, phone_check: x.verdict, left_after_phone_check: true }));
  });

  /* ---- step 4: the answers Collins asks every investor for. Sent as given; nothing is ever filled in for the lead [2026-12-24, Ido] ---- */
  var det = $("s4"), D = {};
  function detErr(n, bad) { det.querySelector('[data-err="' + n + '"]').textContent = bad ? "Please choose one." : ""; det.elements[n].setAttribute("aria-invalid", bad ? "true" : "false"); return !bad; }
  det.addEventListener("input", function (e) { if (e.target.name) detErr(e.target.name, false); });
  det.addEventListener("submit", function (e) {
    e.preventDefault(); var bad = "";
    ["income", "worth", "before"].forEach(function (n) { D[n] = det.elements[n].value; if (!detErr(n, !D[n]) && !bad) bad = n; });
    if (bad) { det.elements[bad].focus(); return; }
    /* [2026-12-25, Ido] keep the answers on our side too, also when no time is picked (comms.preipo_event -> pam.py -> lead + portal note) */
    post(STORE.replace("/quiz", "/visit"), base(answers({ kind: "apply_details" })));
    show(5); loadSlots();
  });
  function answers(o) { o.annual_income = D.income; o.net_worth = D.worth; o.invested_before = D.before; return o; }

  /* ---- step 5: times (Collins via lumara-booking Worker) ---- */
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
    var sw = $("seg");
    if (sameAsET) { sw.hidden = true; return; }
    sw.hidden = false; sw.textContent = tz === ET ? "Show in my time" : "Show in Eastern Time";
  }
  $("seg").addEventListener("click", function () {
    tz = tz === ET ? myTz : ET; paintTz(); regroup(picked ? ymd(picked) : null);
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
  /* [2026-12-29, Ido] Collins picks the advisor from the lead's own net worth + invested-before, so both go with every times read. A lead
     matched to one advisor gets a short (or empty) list: only then a date can be asked for. Never Calendly there: it books any advisor. */
  var SHORT = 6, loadSeq = 0, another = document.createElement("label"), etDay = function (t) { return new Date(t).toLocaleDateString("en-CA", { timeZone: ET }); };
  another.hidden = true; another.className = "msg"; another.innerHTML = 'None of these work? Try another date: <input type="date" style="min-height:44px;padding:0 10px;font:inherit;border:1.5px solid #c3ccd6;border-radius:10px">';
  $("msg").parentNode.insertBefore(another, $("msg"));
  var anotherDate = another.querySelector("input"); anotherDate.min = etDay(Date.now()); anotherDate.max = etDay(Date.now() + 31 * 864e5);
  anotherDate.addEventListener("change", function () { if (anotherDate.value) loadSlots("", anotherDate.value); });
  function loadSlots(note, day, given) {
    var n = ++loadSeq, ask = { invested_before: D.before, net_worth: D.worth }; if (day) ask.day = day;
    paintTz(); picked = null; $("msg").textContent = note || "Loading open times..."; $("go").disabled = true; $("times").innerHTML = ""; $("when").hidden = true; $("cal").hidden = true;
    (given && given.length ? Promise.resolve({ ok: true, slots: given }) : api("/lumara/collins/slots?" + new URLSearchParams(ask), { method: "GET" }, 30000)).then(function (j) {
      if (n !== loadSeq) return;
      if (!j.ok || !j.slots) { another.hidden = true; fallback(); return; }
      another.hidden = !day && j.slots.length > SHORT;
      if (!j.slots.length) { $("msg").textContent = day ? "No open times that day. Please try another date." : "No open times in the next few days. Please try another date."; return; }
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
      body: JSON.stringify({ event_id: eventID, name: lead.name, email: lead.email, phone: lead.phone, accredited: "yes", invest: A.inv,
                             annual_income: D.income, net_worth: D.worth, invested_before: D.before,
                             start_iso: picked, website: "", utm: UTM, fbclid: Q.get("fbclid") || "" }) }, 45000).then(function (j) {
      if (j.outcome === "booked") { done(j); return; }
      if (j.outcome === "dry_run" && j.dry_reason === "test_email") { testDone(j); return; }
      if (j.outcome === "slot_taken") { go.textContent = "Confirm my time"; loadSlots("That time is not open. Please pick another.", "", j.slots); return; }
      if (j.outcome === "phone_failed") { go.textContent = "Confirm my time"; go.disabled = false; form.removeAttribute("data-sent"); show(3); phoneFailed(lead.name, lead.email, lead.phone, { verdict: j.verdict, message: j.reason }); return; }
      if (j.outcome === "already_booked") { go.textContent = "Confirm my time"; $("msg").textContent = "You already have a call booked with Collins Investment Partners. Please check your email for the details."; return; }
      if (j.outcome === "unknown") { $("doneWho").textContent = "We are confirming your time. Please check your email for a confirmation from Collins Investment Partners. If none arrives within an hour, we will call you."; $("sDone").querySelector(".q").textContent = "Almost done"; $("doneWhen").textContent = ""; $("gcal").hidden = true; $("ics").hidden = true; show("done"); return; }
      fallback();
    });
  });
  /* One of our own test emails (@renaissancegrowth.io): the whole path worked and Collins was not contacted. Add ?pixeltest=1 to also send
     the browser Schedule to Meta, to check it in Events Manager. */
  function testDone(j) {
    booked = true; var r = (j.request && j.request.body) || {};
    if (Q.get("pixeltest") === "1") fb("Schedule", { content_name: "Lumara discovery call" }, "sch-" + eventID);
    $("sDone").querySelector(".q").textContent = "Test passed, nothing was booked"; $("doneWhen").textContent = fFullTz(picked);
    $("doneWho").textContent = "Test email, so Collins was not contacted. A real lead gets booked here. Collins would receive: " +
      [r.investment_size, "income " + r.annual_income, "net worth " + r.net_worth, "invested before: " + r.invested_before].join(", ") + ".";
    $("sDone").querySelector(".next").style.display = "none"; $("gcal").parentNode.style.display = "none"; show("done");
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function icsDate(d) { return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + "T" + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + "00Z"; }
  function done(j) {
    booked = true;
    var sid = "sch-" + eventID, when = j.start_iso ? fFullTz(j.start_iso) : "";
    fb("Schedule", { content_name: "Lumara discovery call" }, sid);
    capi("Schedule", sid, lead, { content_name: "Lumara discovery call" });
    post(BOOKED, answers({ invitee_email: lead.email, quiz_event_id: eventID, source: "lumara_apply", booking: "collins_api", start_iso: j.start_iso || "", booking_id: j.booking_id || "" }));
    $("doneWhen").textContent = when;
    if (j.start_iso) {
      var st = new Date(j.start_iso), en = new Date(st.getTime() + 15 * 6e4), title = "15-minute call with Collins Investment Partners (Lumara)";
      $("gcal").href = "https://calendar.google.com/calendar/render?action=TEMPLATE&text=" + encodeURIComponent(title) + "&dates=" + icsDate(st) + "/" + icsDate(en) + "&details=" + encodeURIComponent("An advisor will call the mobile number you provided.");
      $("ics").href = "data:text/calendar;charset=utf-8," + encodeURIComponent(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Lumara//Apply//EN", "BEGIN:VEVENT", "UID:" + eventID + "@lumaralp.com", "DTSTAMP:" + icsDate(new Date()),
        "DTSTART:" + icsDate(st), "DTEND:" + icsDate(en), "SUMMARY:" + title, "DESCRIPTION:An advisor will call the mobile number you provided.", "END:VEVENT", "END:VCALENDAR"].join("\r\n"));
    } else { $("gcal").hidden = true; $("ics").hidden = true; }
    if (j.mock) $("doneWho").textContent += " (Preview only: nothing was booked.)";
    show("done");
  }

  /* ---- load ---- */
  if (!LIVE) $("pv").hidden = false;
  fb("ViewContent", { content_name: "Lumara apply", content_category: "pre-IPO" });
  post(STORE.replace("/quiz", "/visit"), base({ kind: "apply_view" }));
  /* ---- funnel chrome: CTA scroll, sticky CTA, VSL ---- */
  function toForm() { started = true; $("apply").scrollIntoView({ behavior: "smooth", block: "start" }); }
  document.querySelectorAll("[data-go]").forEach(function (b) { b.addEventListener("click", toForm); });
  $("mis").addEventListener("click", function () { A.acc = ""; A.inv = ""; show(1); });
  /* floating "Book your 15-min call": shown only when no other booking CTA is on screen. Hidden while the form card, the closing card or the
     footer is in view, while any in-page "Book your consultation" button is fully visible, near the very top, and after a booking / decline. */
  (function () {
    var st = $("sticky"), ticking = false;
    function inView(el, full) { var r = el.getBoundingClientRect(), vh = window.innerHeight || 800; return full ? (r.top >= 0 && r.bottom <= vh && r.height > 0) : (r.bottom > 0 && r.top < vh && r.height > 0); }
    function update() {
      ticking = false;
      var hide = finished || window.scrollY < 120;
      if (!hide) { ["apply", "closing-card"].forEach(function (id) { var e = $(id); if (e && inView(e, false)) hide = true; }); }
      if (!hide) { var f = document.querySelector("footer"); if (f && inView(f, false)) hide = true; }
      if (!hide) { var bs = document.querySelectorAll("[data-go]"); for (var i = 0; i < bs.length; i++) { if (st.contains(bs[i]) || bs[i].closest(".bar")) continue; if (inView(bs[i], true)) { hide = true; break; } } }
      st.classList.toggle("on", !hide);
    }
    function req() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }
    addEventListener("scroll", req, { passive: true }); addEventListener("resize", req); setTimeout(update, 300);
    window.__pillUpdate = update;
  })();
  var VSL_SRC = window.LUMARA_VSL_SRC || (LIVE ? "/vsl-main.mp4" : "https://lumaralp.com/vsl-main.mp4"), vid = $("vid"), pl = $("play");
  function startVideo(muted) {
    if (!vid.getAttribute("src")) vid.src = VSL_SRC;
    vid.hidden = false; $("poster").hidden = true; pl.hidden = true; vid.controls = true; vid.muted = !!muted;
    var p = vid.play(); if (p && p.catch) p.catch(function () { vid.controls = true; });
  }
  pl.addEventListener("click", function () { startVideo(false); });
  /* scroll reveal: never leave a section invisible. Reveal anything in or above the viewport on every scroll/resize (so a fast scroll or
     anchor jump that skips an element still reveals it), plus an IntersectionObserver and a timed sweep as backups. */
  (function () {
    var els = [].slice.call(document.querySelectorAll(".hp .rv"));
    function sweep() { var vh = window.innerHeight || 800; els = els.filter(function (e) { if (e.getBoundingClientRect().top < vh * 1.05) { e.classList.add("in"); return false; } return true; }); if (!els.length) { removeEventListener("scroll", sweep); removeEventListener("resize", sweep); } }
    if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) { els.forEach(function (e) { e.classList.add("in"); }); return; }
    addEventListener("scroll", sweep, { passive: true }); addEventListener("resize", sweep);
    if (window.IntersectionObserver) { var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { rootMargin: "0px 0px -4% 0px" }); els.forEach(function (e) { io.observe(e); }); }
    setTimeout(sweep, 600); setTimeout(sweep, 2000);
    setTimeout(function () { document.querySelectorAll(".hp .rv:not(.in)").forEach(function (e) { if (e.getBoundingClientRect().top < (window.innerHeight || 800)) e.classList.add("in"); }); }, 4000);
  })();
  (function () {
    var ph = document.querySelector('input[name="phone"]'); if (!ph) return;
    ph.addEventListener("input", function () {
      var v = ph.value, plus = /^\s*\+/.test(v); if (plus) return; /* international: leave as typed */
      var d = v.replace(/\D/g, ""); if (d.length === 11 && d[0] === "1") d = d.slice(1); d = d.slice(0, 10);
      var o = d; if (d.length > 6) o = "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6); else if (d.length > 3) o = "(" + d.slice(0, 3) + ") " + d.slice(3); else if (d.length > 0 && d.length === 3) o = "(" + d;
      ph.value = o;
    });
  })();
  window.__lumaraApply = { phoneE164: phoneE164 };
})();
