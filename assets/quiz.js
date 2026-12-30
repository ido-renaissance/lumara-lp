/* Lumara quiz funnel v3 [2026-12-02, one-screen form, Asana 1220918481857694; v2 2026-11-30 was one question per screen]
   Five fields on ONE screen, one submit, BEFORE the Calendly booking:
     name, email, phone (-> Calendly a3, E.164),
     accredited (yes / no)                    -> Calendly a1 ("Yes" / "No")
     invest ($25K / $50K-$100K / $250K+)      -> Calendly a2 ("at least $50,000?": "Yes" for $50K and up;
       values 25-50k / 50-100k / 250k+          [2026-12-02] not prefilled for $25K, the lead answers it)
   On a valid submit:
     1. Meta Lead fires ONCE, here, with an eventID (fbq track Lead -> both pixels inited on the page; Brian's dataset is
        "Lumara (AdScale)" 1185212467290713). The same eventID goes to the CAPI endpoint (when CAPI_ENDPOINT is set) so Meta
        dedupes browser + server.
     2. Collins' Calendly event opens INLINE with name, email, a1, a2, a3 and the landing page's utm_* prefilled; if
        widget.js is blocked, the browser goes to the same URL instead.
   On calendly.event_scheduled (booking made in the inline widget): Meta Schedule fires ONCE, here, with its own eventID;
   the page's listener then goes to /confirmation-page/?sch=1, and that page skips its own Schedule when sch=1.
   Off lumaralp.com (previews, localhost) pixel calls are logged, not sent, unless window.LUMARA_QUIZ_FORCE_PIXEL is
   true (QA stubs fbq and sets it). Nothing is stored in the browser except the once-per-booking Schedule flag.
   [2026-12-01] On a live submit the answers are also beaconed to our worker (/preipo/quiz) and, on a booking, the quiz email to
   /preipo/booked-beacon: the middle-of-funnel follow-up for people who answer but don't book.
   [2026-12-03, card 1221146494138068, Joel (Collins) email 12-03] Collins Booking API instead of Calendly: an accredited "Yes"
   gets OUR time picker (Collins' open times via the lumara-booking Worker, booking-api/collins-booking.mjs, which holds the key);
   the pick is booked through Collins' partner API with investment_size = the $25,000 / $50,000-$100,000 / $250,000+ answer.
   Calendly stays as the FALLBACK only: Worker unreachable / not deployed / no times / Collins paused, rate-limited or refusing,
   and for an accredited "No" (Collins' API books accredited investors only). Schedule + booked-beacon fire on the API booking
   exactly as they did on calendly.event_scheduled. Human setters keep https://book.ciplp.com/book/ido (not this form). */
(function () {
  "use strict";
  var CALENDLY_URL = window.CALENDLY_URL || "https://calendly.com/d/cyt6-fj4-nj7/discovery-call-with-collins-investment-partners";
  /* [2026-12-01, Pre-IPO ads pipeline (Aside aU8jrrt2vogDQV1H), Ido #ipo-ads "make sure our middle of funnel is strong for those who
     fill out the form but didn't book"] The quiz answers go to our comms worker, which stores them (comms.preipo_event 'quiz_submit')
     so the people who answer and then don't book get the email / call / text follow-up. It does NOT call Meta yet: when the server
     Lead is built (capi/lead-capi.mjs) it reuses this same beacon and event_id. Empty = nothing leaves the browser but the pixel. */
  var CAPI_ENDPOINT = "https://comms-orchestration.renaissance-84e.workers.dev/preipo/quiz";
  var BOOKED_ENDPOINT = "https://comms-orchestration.renaissance-84e.workers.dev/preipo/booked-beacon";
  /* [2026-12-03] the Collins booking proxy (Cloudflare Worker). Until it is deployed with the key, every call fails and the form
     falls back to Calendly, so this line is safe to ship first. QA overrides it with window.LUMARA_BOOKING_API (a mock). */
  var BOOKING_API = window.LUMARA_BOOKING_API !== undefined ? window.LUMARA_BOOKING_API : "https://lumara-booking.renaissance-84e.workers.dev";
  var LIVE_HOSTS = { "lumaralp.com": 1, "www.lumaralp.com": 1 };
  var INVEST_50K = { "50-100k": "Yes", "250k+": "Yes", "100k+": "Yes" };   /* Collins' a2: "at least $50,000?". Our minimum is $25,000, so
                                                              $25-50K is not prefilled (the lead answers); never prefill "Yes" for it. */
  var FIELDS = ["name", "email", "phone", "accredited", "invest"];   /* validation + focus order */
  var RADIO = { accredited: ["yes", "no"], invest: ["25-50k", "50-100k", "250k+"] };

  /* [2026-12-01] fetch keepalive first: ad blockers drop navigator.sendBeacon (request type "ping"), which lost the test fills
     from a blocker-equipped browser; sendBeacon stays as the fallback. text/plain + no-cors = no preflight. */
  function post(url, obj) {
    var body = JSON.stringify(obj);
    try {
      if (window.fetch) {
        fetch(url, { method: "POST", body: body, keepalive: true, mode: "no-cors", headers: { "Content-Type": "text/plain" } })
          .catch(function () { try { navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: "text/plain" })); } catch (e) {} });
        return;
      }
    } catch (e) {}
    try { navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: "text/plain" })); } catch (e) {}
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "lq-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
  }
  function live() { return !!LIVE_HOSTS[location.hostname] || window.LUMARA_QUIZ_FORCE_PIXEL === true; }
  function phoneE164(raw) {
    var s = String(raw || "").trim(), d = s.replace(/\D/g, "");
    if (s.charAt(0) === "+") return d.length >= 8 && d.length <= 15 ? "+" + d : "";
    if (d.length === 10) return "+1" + d;
    if (d.length === 11 && d.charAt(0) === "1") return "+" + d;
    return "";
  }
  function cookie(n) {
    var m = document.cookie.match(new RegExp("(?:^|; )" + n + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  }
  function calendlyUrl(a) {
    /* encodeURIComponent, not URLSearchParams: Calendly's widget re-encodes a "+" literally ("Qa+Tester") */
    var p = [["hide_gdpr_banner", "1"], ["name", a.name], ["email", a.email]];
    if (a.accredited === "yes" || a.accredited === "no") p.push(["a1", a.accredited === "yes" ? "Yes" : "No"]);   /* [2026-12-02 FIX 2] always pre-mark Collins' a1 from the form */
    if (INVEST_50K[a.invest]) p.push(["a2", INVEST_50K[a.invest]]);
    p.push(["a3", a.phone]);
    new URLSearchParams(location.search).forEach(function (v, k) { if (/^utm_(source|medium|campaign|content|term)$/.test(k)) p.push([k, v]); });
    return CALENDLY_URL + (CALENDLY_URL.indexOf("?") === -1 ? "?" : "&") +
      p.map(function (kv) { return encodeURIComponent(kv[0]) + "=" + encodeURIComponent(kv[1]); }).join("&");
  }
  function answers(a) {   /* the two qualifying answers, no PII: safe for the browser pixel */
    return { accredited: a.accredited, invest_range: a.invest };
  }
  /* [2026-12-24] server-side Meta event through the lumara-booking Worker, same event_id as the pixel (Meta dedupes) */
  function capi(name, id, a, custom) {
    if (!BOOKING_API || !a || !a.email) return;
    post(BOOKING_API + "/lumara/capi", { event_name: name, event_id: id, event_source_url: location.href, fbp: cookie("_fbp"), fbc: cookie("_fbc"),
      fbclid: new URLSearchParams(location.search).get("fbclid") || "", user: { name: a.name, email: a.email, phone: a.phone }, custom: custom || {} });
  }
  function fireLead(a, eventID) {
    var data = answers(a); data.content_name = "Lumara quiz";
    var on = live();
    if (on && typeof window.fbq === "function") {
      window.fbq("track", "Lead", data, { eventID: eventID });
    } else if (window.console) {
      console.info("[lumara-quiz] preview host, Lead not sent:", data, { eventID: eventID });
    }
    if (on) capi("Lead", eventID, a, data);
    if (on && CAPI_ENDPOINT) {
      post(CAPI_ENDPOINT, { event_id: eventID, event_source_url: location.href, name: a.name, email: a.email, phone: a.phone,
                            accredited: a.accredited, invest: a.invest,
                            fbp: cookie("_fbp"), fbc: cookie("_fbc"), fbclid: new URLSearchParams(location.search).get("fbclid") || "" });
    }
    return on;
  }

  /* Booking made in the inline widget. Called by the page's calendly.event_scheduled listener BEFORE it redirects;
     returns true when Schedule was sent here (the listener then adds ?sch=1 so /confirmation-page/ does not send it again). */
  var booked = false;
  /* [2026-12-25, Ido] the three Collins answers are kept on our side too (comms.preipo_event -> pam.py -> lead), exactly as picked */
  function withDetails(o, a) { a = a || {}; o.annual_income = a.income || ""; o.net_worth = a.worth || ""; o.invested_before = a.before || ""; return o; }
  function onBooked() {
    if (booked) return true;
    booked = true;
    var q = window.__lumaraQuizLast || {}, eventID = "sch-" + (q.eventID || uuid());
    var data = { content_name: "Lumara discovery call" };
    q.scheduleEventID = eventID;
    /* [2026-12-01] tell our worker WHO booked (the quiz email + the quiz event_id), so the follow-up stops for them. Calendly's
       postMessage carries opaque URIs only, so the page's own booked-beacon cannot name the person. Live host only. */
    if (live() && q.email) post(BOOKED_ENDPOINT, withDetails({ invitee_email: q.email, quiz_event_id: q.eventID || "", source: "lumara_quiz",
      booking: q.booking ? "collins_api" : "", start_iso: (q.booking && q.booking.start_iso) || "", booking_id: (q.booking && q.booking.booking_id) || "" }, q.lead));
    if (live() && typeof window.fbq === "function") {
      window.fbq("track", "Schedule", data, { eventID: eventID });
      capi("Schedule", eventID, q.lead, data);
      try { sessionStorage.setItem("lp_schedule_fired", "1"); } catch (e) {}
      q.scheduleSent = true;
      return true;
    }
    if (window.console) console.info("[lumara-quiz] preview host, Schedule not sent:", data, { eventID: eventID });
    q.scheduleSent = false;
    return false;
  }

  function setErr(form, name, msg) {
    var el = form.querySelector('[data-err="' + name + '"]');
    if (el) el.textContent = msg || "";
    var f = form.querySelector('input[name="' + name + '"]');
    if (f && f.setAttribute) f.setAttribute("aria-invalid", msg ? "true" : "false");
    return !msg;
  }
  function read(form) {
    var v = function (n) {
      var f = form.elements[n];
      if (!f) return "";
      if (f.length !== undefined && !f.tagName) {   /* RadioNodeList: .value is "" when nothing is checked */
        for (var i = 0; i < f.length; i++) if (f[i].checked) return f[i].value;
        return "";
      }
      return String(f.value || "").trim();
    };
    return { name: v("name").replace(/\s+/g, " "), email: v("email").toLowerCase(), phoneRaw: v("phone"),
             accredited: v("accredited"), invest: v("invest") };
  }
  function validField(form, a, name) {
    if (RADIO[name]) return setErr(form, name, RADIO[name].indexOf(a[name]) !== -1 ? "" : "Please choose one.");
    if (name === "name") return setErr(form, "name", a.name.length < 2 ? "Please enter your full name." : "");
    if (name === "email") return setErr(form, "email", /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email) ? "" : "Please enter a valid email.");
    a.phone = phoneE164(a.phoneRaw);
    return setErr(form, "phone", a.phone ? "" : "Please enter a valid phone number.");
  }

  function openCalendly(form, url) {
    var host = document.getElementById(form.getAttribute("data-cal-host") || "calInline");
    function go() { window.location.href = url; }
    if (!host) { setTimeout(go, 400); return; }
    form.hidden = true;
    host.hidden = false;
    var card = host.closest("[data-quiz-card]");
    if (card) card.classList.add("is-cal");
    var tries = 0;
    (function mount() {
      if (host.querySelector("iframe")) return;
      if (window.Calendly && window.Calendly.initInlineWidget) {
        try { window.Calendly.initInlineWidget({ url: url, parentElement: host }); } catch (e) {}
        host.removeAttribute("data-url");   /* widget.js must not re-scan and mount a second iframe */
        if (host.querySelector("iframe")) { host.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
      }
      if (++tries > 12) { go(); return; }   /* ~3 s: widget.js blocked -> full page to the same URL */
      setTimeout(mount, 250);
    })();
  }

  /* ---- [2026-12-03] Collins Booking API: our own time picker ---------------------------------------------------------- */
  function api(path, opts, ms) {
    var ctl = window.AbortController ? new AbortController() : null, t = ctl ? setTimeout(function () { ctl.abort(); }, ms) : 0;
    var o = opts || {}; o.mode = "cors"; o.credentials = "omit"; if (ctl) o.signal = ctl.signal;
    return fetch(BOOKING_API + path, o).then(function (r) { return r.json().catch(function () { return { ok: false, outcome: "failed" }; }); })
      .catch(function () { return { ok: false, outcome: "failed", reason: "network" }; })
      .then(function (j) { clearTimeout(t); return j || { ok: false, outcome: "failed" }; });
  }
  function esc(x) { return String(x).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  var fmtDay = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
  var fmtTime = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  var fmtFull = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  var dayKey = function (d) { return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); };

  function finishBooked(host, res) {
    if (window.__lumaraQuizLast) window.__lumaraQuizLast.booking = res;
    var sch = onBooked({ api: true });
    if (window.__preipoBeacon) window.__preipoBeacon("booked-beacon", { booking: "collins_api", start_iso: res.start_iso || "" });
    var when = res.start_iso ? fmtFull.format(new Date(res.start_iso)) : "";
    host.querySelector(".sp").innerHTML = '<p class="sp-h">You are booked' + (when ? " for " + esc(when) : "") + '.</p>' +
      '<p class="sp-sub">A confirmation email from Collins Investment Partners is on its way.</p>';
    var to = window.POST_BOOKING_URL !== undefined ? window.POST_BOOKING_URL : "/confirmation-page/";
    if (to) setTimeout(function () { window.location.href = to + (sch ? "?sch=1" : ""); }, 1200);
  }

  function openPicker(form, a, calUrl) {
    var host = document.getElementById(form.getAttribute("data-cal-host") || "calInline");
    if (!host || !window.fetch || !BOOKING_API) { openCalendly(form, calUrl); return; }
    var q = window.__lumaraQuizLast || {}, fellBack = false, card = host.closest("[data-quiz-card]");
    function fallback() { if (fellBack) return; fellBack = true; host.classList.remove("is-api"); if (card) card.classList.remove("is-api"); host.innerHTML = ""; openCalendly(form, calUrl); }
    form.hidden = true; host.hidden = false; host.classList.add("is-api");
    if (card) card.classList.add("is-api");
    host.innerHTML = '<div class="sp" role="region" aria-label="Pick a time for your call">' +
      '<p class="sp-h">Pick a time for your call with Collins Investment Partners</p>' +
      '<p class="sp-sub sp-tz"></p><label class="sp-sub sp-another" style="display:none">None of these work? Try another date: <input class="sp-date" type="date" style="min-height:44px;padding:0 10px;font:inherit;border:1.5px solid #c3ccd6;border-radius:10px"></label><div class="sp-days" role="group" aria-label="Day"></div>' +
      '<div class="sp-times" role="group" aria-label="Time"></div><p class="sp-msg" aria-live="polite">Loading open times...</p>' +
      '<button class="btn sp-go" type="button" disabled>Confirm this time</button></div>';
    host.scrollIntoView({ behavior: "smooth", block: "start" });
    var days = host.querySelector(".sp-days"), times = host.querySelector(".sp-times"), msg = host.querySelector(".sp-msg"),
        go = host.querySelector(".sp-go"), picked = null, byDay = {}, order = [];
    try { host.querySelector(".sp-tz").textContent = "Times shown in your time zone (" + Intl.DateTimeFormat().resolvedOptions().timeZone + ")."; } catch (e) {}

    function showDay(k) {
      days.querySelectorAll("button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-k") === k ? "true" : "false"); });
      times.innerHTML = byDay[k].map(function (s) {
        return '<button type="button" aria-pressed="false" data-iso="' + esc(s.iso) + '">' + esc(fmtTime.format(new Date(s.iso))) + "</button>";
      }).join("");
      picked = null; go.disabled = true;
    }
    /* [2026-12-29, Collins] the times depend on this lead's own two answers, so they go with every read. A short or empty list is
       normal for some leads: they pick another date (never Calendly, which would book them with any advisor). */
    var date = host.querySelector(".sp-date"), seq = 0, iso = function (t) { return new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }); };
    date.min = iso(Date.now()); date.max = iso(Date.now() + 31 * 86400000);
    date.addEventListener("change", function () { if (date.value) load("", date.value); });
    function load(note, day, given) {
      var n = ++seq;
      msg.textContent = note || "Loading open times..."; go.disabled = true; picked = null; times.innerHTML = ""; days.innerHTML = "";
      var ask = "?" + new URLSearchParams(day ? { invested_before: a.before, net_worth: a.worth, day: day } : { invested_before: a.before, net_worth: a.worth });
      (given && given.length ? Promise.resolve({ ok: true, slots: given }) : api("/lumara/collins/slots" + ask, { method: "GET" }, 30000)).then(function (j) {
        if (n !== seq) return;   /* a newer date was picked meanwhile */
        if (!j.ok || !j.slots) { fallback(); return; }
        host.querySelector(".sp-another").style.display = day || j.slots.length <= 6 ? "" : "none";   /* a full list looks as before */
        if (!j.slots.length) { msg.textContent = day ? "No open times that day. Please try another date." : "No open times in the next few days. Please pick another date."; return; }
        byDay = {}; order = [];
        j.slots.forEach(function (s) { var k = dayKey(new Date(s.iso)); if (!byDay[k]) { byDay[k] = []; order.push(k); } byDay[k].push(s); });
        days.innerHTML = order.map(function (k) {
          return '<button type="button" data-k="' + k + '" aria-pressed="false">' + esc(fmtDay.format(new Date(byDay[k][0].iso))) + "</button>";
        }).join("");
        msg.textContent = note || ""; showDay(order[0]);
      });
    }
    days.addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) showDay(b.getAttribute("data-k")); });
    times.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      times.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      picked = b.getAttribute("data-iso"); go.disabled = false; msg.textContent = "";
    });
    go.addEventListener("click", function () {
      if (!picked || go.disabled) return;
      go.disabled = true; go.textContent = "Booking..."; msg.textContent = "";
      api("/lumara/collins/book", { method: "POST", headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ event_id: q.eventID || uuid(), name: a.name, email: a.email, phone: a.phone, accredited: a.accredited,
                               invest: a.invest, annual_income: a.income, net_worth: a.worth, invested_before: a.before,
                               start_iso: picked, website: "" }) }, 45000).then(function (j) {
        go.textContent = "Confirm this time";
        if (j.outcome === "booked") { finishBooked(host, j); return; }
        if (j.outcome === "slot_taken") { load("That time is not open. Please pick another.", "", j.slots); return; }
        if (j.outcome === "phone_failed") {   /* [2026-12-30] the Worker refused a number that failed its check: never Calendly on it */
          msg.textContent = (j.reason || "We could not reach that number.") + " Please re-enter the form with a mobile number that works."; return; }
        if (j.outcome === "already_booked") { msg.textContent = "You already have a call booked with Collins Investment Partners. Please check your email for the details."; return; }
        if (j.outcome === "unknown") {   /* it may have booked: never offer a second booking */
          host.querySelector(".sp").innerHTML = '<p class="sp-h">We are confirming your time.</p>' +
            '<p class="sp-sub">Please check your email for a confirmation from Collins Investment Partners. If none arrives within an hour, we will call you.</p>';
          return;
        }
        if (j.outcome === "dry_run" && (!live() || j.dry_reason === "test_email")) {   /* preview / QA: the Worker built the body and sent nothing */
          if (window.console) console.info("[lumara-quiz] dry run, nothing booked:", j.request);
          q.dryRun = j.request; msg.textContent = "Test passed: this is a test email, so nothing was booked. A real lead gets booked here."; return;
        }
        fallback();   /* paused, rate-limited, refused, auth, failed, or a dry-run Worker on the live site */
      });
    });
    askDetails(host, a, function () { load(); });
  }

  /* [2026-12-24, Ido] the three answers Collins asks every investor for, asked before the times. Sent as given; never filled in for the lead. */
  var DETAILS = [
    ["income", "Annual income", ["Under $100k", "$100k–$200k", "$200k–$300k", "$300k–$500k", "$500k–$1M", "$1M+"]],
    ["worth", "Net worth, not counting your home", ["Under $500k", "$500k–$1M", "$1M–$2.5M", "$2.5M–$5M", "$5M–$10M", "$10M+"]],
    ["before", "Have you invested in private companies before?", ["Yes", "No"]]];
  function askDetails(host, a, next) {
    var sp = host.querySelector(".sp"), f = document.createElement("form");
    f.className = "sp"; f.noValidate = true; f.setAttribute("aria-label", "Three quick questions for your advisor");
    f.innerHTML = '<p class="sp-h">Three quick questions for your advisor</p><p class="sp-sub">These go to Collins Investment Partners before the call.</p>' +
      DETAILS.map(function (d) {
        return '<label style="display:block;margin:14px 0 0;font-weight:600;font-size:15px">' + d[1] + '<select name="' + d[0] +
          '" style="display:block;width:100%;min-height:50px;margin-top:6px;padding:0 12px;font:inherit;font-weight:400;font-size:17px;color:inherit;background-color:#fff;border:1.5px solid #c3ccd6;border-radius:10px">' +
          '<option value="">Choose one</option>' + d[2].map(function (o) { return "<option>" + esc(o) + "</option>"; }).join("") + "</select></label>";
      }).join("") + '<p class="sp-msg" aria-live="polite"></p><button class="btn sp-next" type="submit">See available times</button>';
    sp.style.display = "none"; host.insertBefore(f, sp);   /* .sp is display:grid, so [hidden] would not hide it */
    f.addEventListener("submit", function (e) {
      e.preventDefault(); var bad = null;
      DETAILS.forEach(function (d) { a[d[0]] = d[0] === "before" ? f.elements[d[0]].value.toLowerCase() : f.elements[d[0]].value; if (!a[d[0]] && !bad) bad = f.elements[d[0]]; });
      if (bad) { f.querySelector(".sp-msg").textContent = "Please answer all three."; bad.focus(); return; }
      if (live()) post(BOOKED_ENDPOINT.replace("/booked-beacon", "/visit"),
        withDetails({ kind: "apply_details", source: "lumara_quiz", event_id: (window.__lumaraQuizLast || {}).eventID || "" }, a));
      host.removeChild(f); sp.style.display = ""; next();
    });
  }

  function wire(form) {
    form.setAttribute("novalidate", "");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (form.getAttribute("data-sent")) return;   /* one Lead per page view */
      var a = read(form), firstBad = null;
      FIELDS.forEach(function (n) { if (!validField(form, a, n) && !firstBad) firstBad = n; });
      if (firstBad) {
        var el = form.querySelector('input[name="' + firstBad + '"]');
        if (el && el.focus) el.focus({ preventScroll: true });
        if (el && el.scrollIntoView) el.closest(".q-row").scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      form.setAttribute("data-sent", "1");
      var btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = "Opening the calendar..."; }
      var eventID = uuid(), url = calendlyUrl(a);
      var sent = fireLead(a, eventID);
      window.__lumaraQuizLast = { eventID: eventID, calendlyUrl: url, pixelSent: sent, answers: answers(a), email: a.email, lead: a };
      if (BOOKING_API && a.accredited === "yes") openPicker(form, a, url); else openCalendly(form, url);
    });
    /* clear an error while the visitor types or picks ("input"), never on blur ("change"): a blur-time clear shifts the
       layout under the pointer and the first click on the submit button misses it. */
    form.querySelectorAll("input").forEach(function (f) {
      f.addEventListener("input", function () { setErr(form, f.name, ""); });
    });
  }

  function init() { document.querySelectorAll("form[data-lumara-quiz]").forEach(wire); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.__lumaraQuiz = { phoneE164: phoneE164, calendlyUrl: calendlyUrl, onBooked: onBooked, bookingApi: BOOKING_API };
  window.__lumaraOnBooked = onBooked;
})();
