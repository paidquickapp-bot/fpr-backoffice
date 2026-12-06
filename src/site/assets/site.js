// Free Property Review public site: menu, visit source tracking, Property Problem Solver,
// guide form and the 24/7 chat with Chad (AI assistant). No outside scripts.
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var store = {
    get: function (k, s) { try { var v = (s ? sessionStorage : localStorage).getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set: function (k, v, s) { try { (s ? sessionStorage : localStorage).setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  function post(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Something went wrong.' }; }); })
      .catch(function () { return { ok: false, error: 'Connection problem. Please try again, or call or text us.' }; });
  }

  // ---------- menu ----------
  var mb = $('.menu-btn'), nav = $('#mainnav');
  if (mb && nav) mb.addEventListener('click', function () { var o = nav.classList.toggle('open'); mb.setAttribute('aria-expanded', o); });

  // ---------- 3D house in How It Works (loads only when it is about to scroll into view) ----------
  var h3 = $('.house3d'), assetV = ((document.currentScript && document.currentScript.src) || '').split('?v=')[1] || '';
  if (h3 && 'IntersectionObserver' in window) {
    var steps = [].slice.call(document.querySelectorAll('.steps-v li[data-fix]'));
    var io = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return;
      io.disconnect();
      import('/site-assets/house3d.js?v=' + assetV).then(function (m) {
        var api = m.mount(h3);
        if (!api) return;
        var level = function () {
          var on = steps.filter(function (li) { return li.classList.contains('on'); });
          return on.length ? Math.max.apply(null, on.map(function (li) { return +li.getAttribute('data-fix'); })) : 0;
        };
        var seen = new IntersectionObserver(function (list) {
          list.forEach(function (e) { if (e.isIntersecting) e.target.classList.add('on'); });
          api.set(level());
        }, { rootMargin: '0px 0px -35% 0px' });
        steps.forEach(function (li) {
          seen.observe(li);
          li.addEventListener('mouseenter', function () { api.set(+li.getAttribute('data-fix')); });
          li.addEventListener('mouseleave', function () { api.set(level()); });
        });
      }).catch(function () {});
    }, { rootMargin: '400px 0px' });
    io.observe(h3.parentNode); // the figure itself stays hidden until the 3D scene is ready
  }

  // ---------- where visitors come from (first and latest touch) ----------
  var q = new URLSearchParams(location.search);
  var now = { source: q.get('utm_source') || '', medium: q.get('utm_medium') || '', campaign: q.get('utm_campaign') || '', ref: document.referrer && document.referrer.indexOf(location.host) < 0 ? document.referrer : '', landing: location.pathname, at: new Date().toISOString() };
  if (q.get('fbclid')) now.source = now.source || 'facebook';
  if (q.get('ttclid')) now.source = now.source || 'tiktok';
  if (q.get('gclid')) now.source = now.source || 'google-ads';
  if (!store.get('fpr_first')) store.set('fpr_first', now);
  if (now.source || now.ref) store.set('fpr_last', now);
  var src = function () { return { first: store.get('fpr_first'), last: store.get('fpr_last') || store.get('fpr_first') }; };
  var vid = store.get('fpr_vid'); if (!vid) { vid = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('fpr_vid', vid); }
  try { navigator.sendBeacon('/api/public/pv', new Blob([JSON.stringify({ path: location.pathname, ref: now.ref, source: now.source, medium: now.medium, campaign: now.campaign, vid: vid })], { type: 'application/json' })); } catch (e) {}

  // ---------- guide form ----------
  var gf = $('[data-guide-form]');
  if (gf) gf.addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('.form-msg', gf), btn = $('button', gf), fd = new FormData(gf);
    btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Sending…';
    post('/api/public/guide', { first: fd.get('first'), email: fd.get('email'), company: fd.get('company'), src: src(), vid: vid }).then(function (r) {
      btn.disabled = false;
      if (r.ok) { gf.innerHTML = '<h3>Check your inbox!</h3><p>The Property Solutions Guide is on its way to ' + esc(fd.get('email')) + '. If you don\'t see it in a few minutes, check your spam folder.</p><p><a class="btn btn-gold" href="#solver">Start my free Property Review</a></p>'; }
      else { msg.className = 'form-msg err'; msg.textContent = r.error || 'Something went wrong.'; }
    });
  });

  // ---------- Property Problem Solver ----------
  var box = $('[data-solver]'), dataEl = $('#solver-data');
  if (box && dataEl) {
    var D = JSON.parse(dataEl.textContent);
    var A = { problem: D.preset || '', goal: '', condition: '', occupancy: '', repairs: '', timeline: '', value: '', mortgage: '' };
    var step = 1, lead = null;
    var labelOf = function (key) { var p = D.problems.filter(function (x) { return x.key === key; })[0]; return p ? p.label : ''; };
    var money = function (s) { var n = Number(String(s || '').replace(/[^\d.]/g, '')); return isFinite(n) ? n : 0; };

    // Which of the five options fit (mirrors the server's matchOptions).
    function matches() {
      var nonOwner = A.occupancy && A.occupancy !== 'Owner-occupied';
      var needsWork = ['Major repairs needed', 'Needs full renovation', 'Damaged / unlivable', 'Minor repairs needed'].indexOf(A.condition) >= 0;
      var heavy = ['Major repairs needed', 'Needs full renovation', 'Damaged / unlivable'].indexOf(A.condition) >= 0;
      var v = money(A.value), m = /no mortgage|none|paid/i.test(A.mortgage) ? 0 : money(A.mortgage);
      var equity = v ? (v - m) / v : null;
      var fast = A.timeline === 'ASAP (within 2 weeks)';
      var wantsKeep = A.goal === 'Keep the property' || A.problem === 'keep';
      var out = [];
      var add = function (key, level) { var o = D.options.filter(function (x) { return x.key === key; })[0]; if (o) out.push({ o: o, level: level }); };
      if (wantsKeep || (A.problem === 'mortgage' && A.occupancy === 'Owner-occupied')) add('keep', 'Recommended');
      if (!wantsKeep || equity === null || equity < 0.15) add('cash', fast || heavy || A.goal === 'Get cash now' || A.goal === 'Stop the monthly expenses' || (equity !== null && equity < 0.2) ? 'Recommended' : 'Possible fit');
      if (needsWork && (nonOwner || !A.occupancy) && (equity === null || equity >= 0.2)) add('funding', A.goal === 'Get repairs completed' || A.goal === 'Keep the property' || !fast ? 'Recommended' : 'Possible fit');
      if (needsWork && (nonOwner || !A.occupancy) && !fast && (equity === null || equity >= 0.25)) add('partner', heavy ? 'Recommended' : 'Possible fit');
      if (equity === null || equity >= 0.1) add('mls', (!heavy && !fast) || A.goal === 'Sell the house' ? 'Recommended' : 'Possible fit');
      if (!out.length) add('cash', 'Recommended');
      return out;
    }

    function choices(list, field, cls) {
      return '<div class="choices ' + (cls || '') + '" role="group">' + list.map(function (c) {
        var key = typeof c === 'string' ? c : c.key, label = typeof c === 'string' ? c : c.label, blurb = typeof c === 'string' ? '' : c.blurb;
        return '<button type="button" class="choice" data-f="' + field + '" data-v="' + esc(key) + '" aria-pressed="' + (A[field] === key) + '">' + esc(label) + (blurb ? '<small>' + esc(blurb) + '</small>' : '') + '</button>';
      }).join('') + '</div>';
    }
    function nav(nextLabel, canBack) {
      return '<div class="solver-nav">' + (canBack ? '<button type="button" class="btn btn-ghost-dark" data-back>Back</button>' : '<span></span>') + '<button type="button" class="btn btn-gold" data-next>' + nextLabel + '</button></div>';
    }
    function top(n, title) {
      return '<div class="step-top"><span>' + (n <= 5 ? 'Step ' + n + ' of 6' : 'Your Solutions') + '</span><span>Property Problem Solver</span></div><div class="bar"><span style="width:' + Math.min(100, n / 6 * 100) + '%"></span></div><h3>' + title + '</h3>';
    }
    function render(focus) {
      var h = '';
      if (step === 1) h = top(1, 'What problem are you having with your property?') + '<p>Pick the one that fits best. You don\'t have to decide whether to sell — we\'ll explore every option.</p>' + choices(D.problems, 'problem') + nav('Continue', false);
      else if (step === 2) h = top(2, 'What are you trying to accomplish?') + '<p>Your goal shapes which solutions we recommend. There are no wrong answers.</p>' + choices(D.goals, 'goal', 'three') + nav('Continue', true);
      else if (step === 3) h = top(3, 'Tell us about the property\'s condition') + '<p>This helps us estimate whether repairs, a sale, or a partnership fits best.</p><p class="qlabel">What\'s the overall condition?</p>' + choices(D.conditions, 'condition', 'three') + '<p class="qlabel">Who lives there now?</p>' + choices(D.occupancy, 'occupancy') + '<label>Estimated repairs needed (optional)<input data-in="repairs" value="' + esc(A.repairs) + '" placeholder="e.g. $30,000 roof + kitchen" maxlength="200"></label>' + nav('Continue', true);
      else if (step === 4) h = top(4, 'What\'s your timeline?') + '<p>Urgency helps us prioritize the right solution for you.</p>' + choices(D.timelines, 'timeline') + nav('Continue', true);
      else if (step === 5) h = top(5, 'A few numbers (your best estimate is fine)') + '<p>We use these to gauge equity and which option pays you the most.</p><div class="grid2"><label>Estimated property value<input data-in="value" inputmode="numeric" value="' + esc(A.value) + '" placeholder="e.g. $250,000" maxlength="40"></label><label>Mortgage balance owed<input data-in="mortgage" value="' + esc(A.mortgage) + '" placeholder="e.g. $90,000 or \'No mortgage\'" maxlength="40"></label></div>' + nav('See My Property Solutions', true);
      else if (step === 6) {
        var m = matches();
        h = top(6, 'Your Property Solution Report') + '<p>Based on a <strong>' + esc(A.condition || 'your') + '</strong> property that is <strong>' + esc(A.occupancy || 'yours') + '</strong>, with a goal to <strong>' + esc(A.goal || 'explore options') + '</strong>, we\'ve matched ' + m.length + ' possible solution' + (m.length === 1 ? '' : 's') + ' from the Free Property Review program.</p>' +
          m.map(function (x) { return '<div class="result"><h4>' + esc(x.o.name) + '<span class="badge' + (x.level === 'Recommended' ? '' : ' maybe') + '">' + x.level + '</span></h4><p>' + esc(x.o.tagline) + '</p><ul>' + x.o.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></div>'; }).join('') +
          '<form data-contact><h3 style="margin-top:24px">Want William to review these numbers?</h3><p>Enter your contact info and property address. We\'ll text you to confirm a few details — free, no obligation.</p>' +
          '<div class="grid2"><label>First name<input name="first" required maxlength="60" autocomplete="given-name"></label><label>Last name<input name="last" maxlength="60" autocomplete="family-name"></label><label>Email<input name="email" type="email" maxlength="120" autocomplete="email"></label><label>Phone<input name="phone" type="tel" required maxlength="20" autocomplete="tel"></label></div>' +
          '<label>Property address<input name="address" required maxlength="160" autocomplete="street-address"></label><div class="grid4"><label>City<input name="city" maxlength="60" value="Jacksonville"></label><label>State<input name="state" maxlength="2" value="FL"></label><label>ZIP<input name="zip" maxlength="10" inputmode="numeric"></label></div>' +
          '<input class="hp" name="company" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<label class="consent"><input type="checkbox" name="consent" value="1"> <span>By checking this box, I agree to receive calls and text messages from Free Property Review at the number provided, including automated messages. Message and data rates may apply. Message frequency varies. Reply STOP to opt out, HELP for help. Consent is not a condition of any purchase. See our <a href="/privacy-policy">Privacy Policy</a>.</span></label>' +
          '<p class="form-msg" role="status" aria-live="polite"></p><div class="solver-nav"><button type="button" class="btn btn-ghost-dark" data-back>Back</button><button class="btn btn-gold" type="submit">Send My Free Property Review</button></div></form>';
      } else if (step === 7) {
        h = '<div class="done"><div class="big">✓</div><h3>Got it, ' + esc(lead.first) + '! Your Property Review is in.</h3><p>William will look over the numbers for ' + esc(lead.address) + ' and reach out' + (lead.texting ? ' — you\'ll get a text from us in a minute to confirm a few details.' : '.') + '</p>' +
          (lead.slots && lead.slots.length ? '<h4>Want to pick a time to talk with William now?</h4><p class="small">Free 15-minute call. Pick what works for you:</p><div class="slots">' + lead.slots.map(function (s) { return '<button type="button" class="slot" data-slot="' + esc(s.iso) + '">' + esc(s.label) + '</button>'; }).join('') + '</div><p class="form-msg" role="status" aria-live="polite"></p>' : '') +
          '<p class="small">Questions now? Call or text <a href="tel:+19048225506">(904) 822-5506</a> or use the chat button.</p></div>';
      } else if (step === 8) {
        h = '<div class="done"><div class="big">📅</div><h3>You\'re booked!</h3><p>' + esc(lead.booked) + '. William will call you at the number you gave us. We\'ll send a reminder.</p></div>';
      }
      box.innerHTML = h;
      if (focus) { var hh = $('h3', box); if (hh) { hh.setAttribute('tabindex', '-1'); hh.focus({ preventScroll: false }); } }
    }
    function need() {
      if (step === 1 && !A.problem) return 'Pick the problem that fits best.';
      if (step === 2 && !A.goal) return 'Pick a goal (or "Not sure yet").';
      if (step === 3 && (!A.condition || !A.occupancy)) return 'Pick the condition and who lives there.';
      if (step === 4 && !A.timeline) return 'Pick a timeline.';
      return '';
    }
    box.addEventListener('click', function (e) {
      var c = e.target.closest('.choice');
      if (c) { A[c.dataset.f] = c.dataset.v; c.parentNode.querySelectorAll('.choice').forEach(function (b) { b.setAttribute('aria-pressed', b === c); }); if (step === 1 || step === 2 || step === 4) { step++; render(true); } return; }
      if (e.target.closest('[data-back]')) { step = Math.max(1, step - 1); render(true); return; }
      if (e.target.closest('[data-next]')) { var n = need(); if (n) { alertMsg(n); return; } if (step === 5) post('/api/public/solver-step', { vid: vid, answers: A }); step++; render(true); return; }
      var s = e.target.closest('[data-slot]');
      if (s && lead) {
        box.querySelectorAll('.slot').forEach(function (b) { b.disabled = true; });
        var msg = $('.form-msg', box); msg.textContent = 'Booking…';
        post('/api/public/book', { token: lead.token, iso: s.dataset.slot }).then(function (r) {
          if (r.ok) { lead.booked = r.label; step = 8; render(true); }
          else { box.querySelectorAll('.slot').forEach(function (b) { b.disabled = false; }); msg.className = 'form-msg err'; msg.textContent = r.error || 'That time was just taken. Pick another.'; }
        });
      }
    });
    function alertMsg(t) { var p = $('.solver-nav', box); var m = $('.form-msg', box); if (!m) { m = document.createElement('p'); m.className = 'form-msg err'; m.setAttribute('role', 'status'); p.parentNode.insertBefore(m, p); } m.className = 'form-msg err'; m.textContent = t; }
    box.addEventListener('input', function (e) { var f = e.target.dataset && e.target.dataset.in; if (f) A[f] = e.target.value; });
    box.addEventListener('submit', function (e) {
      if (!e.target.matches('[data-contact]')) return;
      e.preventDefault();
      var f = e.target, fd = new FormData(f), msg = $('.form-msg', f), btn = $('button[type=submit]', f);
      var body = { answers: A, problemLabel: labelOf(A.problem), matches: matches().map(function (x) { return x.o.name + ' (' + x.level + ')'; }), src: src(), vid: vid, page: location.pathname };
      fd.forEach(function (v, k) { body[k] = v; });
      body.consent = !!fd.get('consent');
      btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Sending…';
      post('/api/public/review', body).then(function (r) {
        btn.disabled = false;
        if (r.ok) { lead = { token: r.token, first: body.first, address: body.address, slots: r.slots, texting: body.consent }; step = 7; render(true); }
        else { msg.className = 'form-msg err'; msg.textContent = r.error || 'Something went wrong.'; }
      });
    });
    render(false);
    // Problem pages: start the solver on the problem they're reading about.
    if (D.preset) { step = 2; render(false); }
  }

  // ---------- text sign-up page (/text-signup) ----------
  var ts = $('[data-text-signup]');
  if (ts) ts.addEventListener('submit', function (e) {
    e.preventDefault();
    var fd = new FormData(ts), msg = $('.form-msg', ts), btn = $('button[type=submit]', ts);
    var body = { answers: {}, problemLabel: 'Text sign-up page', matches: [], page: location.pathname };
    fd.forEach(function (v, k) { body[k] = v; });
    body.consent = !!fd.get('consent');
    btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Sending…';
    post('/api/public/review', body).then(function (r) {
      btn.disabled = false;
      if (r.ok) ts.innerHTML = '<div class="done"><div class="big">✓</div><h3>Got it, ' + esc(body.first) + '!</h3><p>William will review ' + esc(body.address) + ' and reach out' + (body.consent ? ' — you\'ll get a text from us shortly.' : '.') + '</p></div>';
      else { msg.className = 'form-msg err'; msg.textContent = r.error || 'Something went wrong.'; }
    });
  });

  // ---------- booking page (/book/...) ----------
  var bk = $('[data-book-token]');
  if (bk) bk.addEventListener('click', function (e) {
    var b = e.target.closest('[data-iso]'); if (!b) return;
    var m = $('.form-msg', bk); bk.querySelectorAll('.slot').forEach(function (x) { x.disabled = true; }); m.className = 'form-msg'; m.textContent = 'Booking…';
    post('/api/public/book', { token: bk.dataset.bookToken, iso: b.dataset.iso }).then(function (r) {
      if (r.ok) bk.innerHTML = '<div class="done"><div class="big">📅</div><h3>You\'re booked!</h3><p>' + esc(r.label) + '. William will call you then. We\'ll send a reminder.</p></div>';
      else { bk.querySelectorAll('.slot').forEach(function (x) { x.disabled = false; }); m.className = 'form-msg err'; m.textContent = r.error || 'Please pick another time.'; }
    });
  });

  // ---------- Chat with Chad (AI assistant) ----------
  var root = $('#chat-root');
  if (root) {
    var sid = store.get('fpr_chat_sid', true) || (Math.random().toString(36).slice(2) + Date.now().toString(36));
    store.set('fpr_chat_sid', sid, true);
    var history = store.get('fpr_chat_log', true) || [];
    root.innerHTML = '<button class="chat-fab" type="button" aria-expanded="false" aria-controls="chatbox"><span class="dot" aria-hidden="true"></span>Questions? Chat now</button>' +
      '<section class="chat-box" id="chatbox" hidden aria-label="Chat with Free Property Review"><div class="chat-head"><div><strong>Chad · Free Property Review</strong><span>AI assistant · William reviews every chat</span></div><button type="button" aria-label="Close chat" data-close>×</button></div>' +
      '<div class="chat-log" aria-live="polite"></div><form class="chat-form"><label class="hp" for="chatin">Message</label><input id="chatin" autocomplete="off" maxlength="800" placeholder="Type your question…"><button type="submit">Send</button></form><div class="chat-note">Chad is an AI assistant and can make mistakes. William confirms every number personally.</div></section>';
    var fab = $('.chat-fab', root), cb = $('#chatbox'), log = $('.chat-log', root), form = $('.chat-form', root), input = $('#chatin');
    var add = function (who, text, keep) { var d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text; log.appendChild(d); log.scrollTop = log.scrollHeight; if (keep !== false) { history.push([who, text]); store.set('fpr_chat_log', history.slice(-40), true); } return d; };
    var greeted = false;
    function open() {
      cb.hidden = false; fab.setAttribute('aria-expanded', 'true');
      if (!greeted) { greeted = true; log.innerHTML = ''; if (history.length) history.forEach(function (h) { add(h[0], h[1], false); }); else add('bot', "Hi! I'm Chad, the AI assistant for Free Property Review. What's going on with your property? I can explain your options — selling isn't the only one — or set up a free call with William."); }
      input.focus();
    }
    fab.addEventListener('click', function () { cb.hidden ? open() : (cb.hidden = true, fab.setAttribute('aria-expanded', 'false')); });
    $('[data-close]', root).addEventListener('click', function () { cb.hidden = true; fab.setAttribute('aria-expanded', 'false'); fab.focus(); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var t = input.value.trim(); if (!t) return;
      input.value = ''; add('me', t);
      var typing = add('bot typing', 'Chad is typing…', false);
      post('/api/public/chat', { sid: sid, text: t, page: location.pathname, src: src(), vid: vid }).then(function (r) {
        typing.remove();
        add('bot', r.ok ? r.reply : (r.error || 'Sorry — I had trouble there. You can call or text (904) 822-5506.'));
      });
    });
    if (/[?&]chat=1/.test(location.search)) open();
  }
})();
