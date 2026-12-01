/* Lumara quiz funnel v2 [2026-11-30, Brian Johnson's 5 questions, #ipo-ads 11-30; Asana 1220918481857694]
   Five questions, one per screen, BEFORE the Calendly booking (Brian's list, exactly):
     1 name, 2 email, 3 phone (-> Calendly a3, E.164),
     4 accredited (yes / not_sure)            -> Calendly a1 ("Yes" only)
     5 invest ($25-50K / $50-100K / $100K+)   -> Calendly a2 ("$50,000 or more": Yes/No)
   On a valid submit (question 5):
     1. Meta Lead fires ONCE, here, with an eventID (fbq track Lead -> both pixels inited on the page; Brian's dataset is
        "Lumara LP" 5715042662053445). The same eventID goes to the CAPI endpoint (when CAPI_ENDPOINT is set) so Meta
        dedupes browser + server.
     2. Collins' Calendly event opens INLINE with name, email, a1, a2, a3 and the landing page's utm_* prefilled; if
        widget.js is blocked, the browser goes to the same URL instead.
   On calendly.event_scheduled (booking made in the inline widget): Meta Schedule fires ONCE, here, with its own eventID;
   the page's listener then goes to /confirmation-page/?sch=1, and that page skips its own Schedule when sch=1.
   Off lumaralp.com (previews, localhost) pixel calls are logged, not sent, unless window.LUMARA_QUIZ_FORCE_PIXEL is
   true (QA stubs fbq and sets it). Nothing is stored in the browser except the once-per-booking Schedule flag.
   [2026-12-01] On a live submit the answers are also beaconed to our worker (/preipo/quiz) and, on a booking, the quiz email to
   /preipo/booked-beacon: the middle-of-funnel follow-up for people who answer but don't book. */
(function () {
  "use strict";
  var CALENDLY_URL = window.CALENDLY_URL || "https://calendly.com/d/cyt6-fj4-nj7/discovery-call-with-collins-investment-partners";
  /* [2026-12-01, Pre-IPO ads pipeline (Aside aU8jrrt2vogDQV1H), Ido #ipo-ads "make sure our middle of funnel is strong for those who
     fill out the form but didn't book"] The quiz answers go to our comms worker, which stores them (comms.preipo_event 'quiz_submit')
     so the people who answer and then don't book get the email / call / text follow-up. It does NOT call Meta yet: when the server
     Lead is built (capi/lead-capi.mjs) it reuses this same beacon and event_id. Empty = nothing leaves the browser but the pixel. */
  var CAPI_ENDPOINT = "https://comms-orchestration.renaissance-84e.workers.dev/preipo/quiz";
  var BOOKED_ENDPOINT = "https://comms-orchestration.renaissance-84e.workers.dev/preipo/booked-beacon";
  var LIVE_HOSTS = { "lumaralp.com": 1, "www.lumaralp.com": 1 };
  var INVEST_50K = { "25-50k": "No", "50-100k": "Yes", "100k+": "Yes" };   /* Collins' a2: "$50,000 or more" Yes/No */
  var NQ = 5;   /* steps: 1 name, 2 email, 3 phone, 4 accredited, 5 invest (+ submit) */
  var RADIO = { 4: ["accredited", ["yes", "not_sure"]], 5: ["invest", ["25-50k", "50-100k", "100k+"]] };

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
    if (a.accredited === "yes") p.push(["a1", "Yes"]);   /* "Not sure": left for the lead to answer on Calendly */
    p.push(["a2", INVEST_50K[a.invest]], ["a3", a.phone]);
    new URLSearchParams(location.search).forEach(function (v, k) { if (/^utm_(source|medium|campaign|content|term)$/.test(k)) p.push([k, v]); });
    return CALENDLY_URL + (CALENDLY_URL.indexOf("?") === -1 ? "?" : "&") +
      p.map(function (kv) { return encodeURIComponent(kv[0]) + "=" + encodeURIComponent(kv[1]); }).join("&");
  }
  function answers(a) {   /* the two qualifying answers, no PII: safe for the browser pixel */
    return { accredited: a.accredited, invest_range: a.invest };
  }
  function fireLead(a, eventID) {
    var data = answers(a); data.content_name = "Lumara quiz";
    var on = live();
    if (on && typeof window.fbq === "function") {
      window.fbq("track", "Lead", data, { eventID: eventID });
    } else if (window.console) {
      console.info("[lumara-quiz] preview host, Lead not sent:", data, { eventID: eventID });
    }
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
  function onBooked() {
    if (booked) return true;
    booked = true;
    var q = window.__lumaraQuizLast || {}, eventID = "sch-" + (q.eventID || uuid());
    var data = { content_name: "Lumara discovery call" };
    q.scheduleEventID = eventID;
    /* [2026-12-01] tell our worker WHO booked (the quiz email + the quiz event_id), so the follow-up stops for them. Calendly's
       postMessage carries opaque URIs only, so the page's own booked-beacon cannot name the person. Live host only. */
    if (live() && q.email) post(BOOKED_ENDPOINT, { invitee_email: q.email, quiz_event_id: q.eventID || "", source: "lumara_quiz" });
    if (live() && typeof window.fbq === "function") {
      window.fbq("track", "Schedule", data, { eventID: eventID });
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
  function validStep(form, a, step) {
    if (RADIO[step]) {
      var q = RADIO[step];
      return setErr(form, q[0], q[1].indexOf(a[q[0]]) !== -1 ? "" : "Please choose one.");
    }
    if (step === 1) return setErr(form, "name", a.name.length < 2 ? "Please enter your full name." : "");
    if (step === 2) return setErr(form, "email", /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email) ? "" : "Please enter a valid email.");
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

  function wire(form) {
    form.setAttribute("novalidate", "");
    form.classList.add("is-steps");
    var steps = form.querySelectorAll("[data-step]");
    var back = form.querySelector("[data-q-back]"), next = form.querySelector("[data-q-next]");
    var bar = form.querySelector("[data-q-bar]"), count = form.querySelector("[data-q-count]");
    var cur = 1, timer = null;

    function show(n, focus) {
      cur = n;
      steps.forEach(function (s) { s.hidden = Number(s.getAttribute("data-step")) !== n; });
      if (back) back.hidden = n === 1;
      if (next) next.hidden = n === NQ;   /* question 5 has the submit button */
      if (count) count.textContent = "Question " + n + " of " + NQ;
      if (bar) bar.style.width = Math.round(((n - 1) / NQ) * 100) + "%";
      if (focus) {
        var el = form.querySelector('[data-step="' + n + '"] input:checked') || form.querySelector('[data-step="' + n + '"] input');
        if (el && el.focus) el.focus({ preventScroll: true });
      }
    }
    function advance() {
      clearTimeout(timer);
      if (!validStep(form, read(form), cur)) return false;
      if (cur < NQ) show(cur + 1, true);
      return true;
    }
    if (back) back.addEventListener("click", function () { clearTimeout(timer); if (cur > 1) show(cur - 1, true); });
    if (next) next.addEventListener("click", advance);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (form.getAttribute("data-sent")) return;   /* one Lead per page view */
      if (cur < NQ) { advance(); return; }          /* Enter on questions 1-4 = Next */
      var a = read(form);
      for (var s = 1; s <= NQ; s++) if (!validStep(form, a, s)) { show(s, true); return; }
      form.setAttribute("data-sent", "1");
      var btn = form.querySelector('button[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = "Opening the calendar..."; }
      var eventID = uuid(), url = calendlyUrl(a);
      var sent = fireLead(a, eventID);
      window.__lumaraQuizLast = { eventID: eventID, calendlyUrl: url, pixelSent: sent, answers: answers(a), email: a.email };
      openCalendly(form, url);
    });
    /* clear an error while the visitor types or picks ("input"), never on blur ("change"): a blur-time clear shifts the
       layout under the pointer and the first click on the submit button misses it. A pick on question 4 moves on;
       question 5 waits for the submit button. */
    form.querySelectorAll("input").forEach(function (f) {
      f.addEventListener("input", function () { setErr(form, f.name, ""); });
      if (f.type === "radio") f.addEventListener("click", function () {
        clearTimeout(timer);
        timer = setTimeout(function () { if (cur < NQ && RADIO[cur] && RADIO[cur][0] === f.name) advance(); }, 280);
      });
    });
    show(1, false);
  }

  function init() { document.querySelectorAll("form[data-lumara-quiz]").forEach(wire); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.__lumaraQuiz = { phoneE164: phoneE164, calendlyUrl: calendlyUrl, onBooked: onBooked };
  window.__lumaraOnBooked = onBooked;
})();
