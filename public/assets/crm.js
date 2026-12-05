// Back office: seller leads, conversations, calendar and Chad (AI answering) settings.
// Uses the helpers from app.js: $, view, esc, api, toast, routes, route.
(function () {
  const when = s => { if (!s) return ''; const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z'); return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  const ago = s => { if (!s) return ''; const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z'); const m = (Date.now() - d) / 6e4; return m < 1 ? 'just now' : m < 60 ? Math.round(m) + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
  const phone = p => { const d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (p || ''); };
  const name = l => [l.first, l.last].filter(Boolean).join(' ') || phone(l.phone) || l.email || 'Unknown';
  const STAGE_TONE = { 'New': 'GO', 'Contacted': 'CHECK', 'Talking': 'CHECK', 'Appointment set': 'GO', 'Do not contact': 'PASS', 'Not interested': 'muted', 'Nurture': 'muted', 'Closed': 'GO' };
  const stageBadge = s => `<span class="badge ${STAGE_TONE[s] || 'muted'}">${esc(s)}</span>`;
  const SCORE_TONE = { Hot: 'PASS', Warm: 'CHECK', Cold: 'muted' };
  const scoreBadge = s => s ? `<span class="badge ${SCORE_TONE[s] || 'muted'}">${esc(s)}</span>` : '';
  const CH = { sms: 'Text', chat: 'Chat', call: 'Call', email: 'Email', note: 'Note', system: '' };

  // ---------- Leads list + dashboard ----------
  async function leadsView(arg = 'open') {
    const [view_, q] = decodeURIComponent(arg || 'open').split('~');
    const [s, j] = await Promise.all([api('/api/crm/summary'), api(`/api/leads?view=${view_ === 'all' ? '' : view_}${view_.startsWith('stage:') ? '&stage=' + encodeURIComponent(view_.slice(6)) : ''}${view_.startsWith('score:') ? '&score=' + encodeURIComponent(view_.slice(6)) : ''}${q ? '&q=' + encodeURIComponent(q) : ''}`)]);
    const tab = (k, label) => `<a class="tab ${view_ === k ? 'on' : ''}" href="#/leads/${encodeURIComponent(k)}">${label}</a>`;
    const setupMissing = [!s.ai && 'Chad is in basic mode (add ANTHROPIC_API_KEY for full AI)', s.sms !== 'live' && 'Texts and calls are not connected yet (add your Twilio keys)', s.email !== 'live' && 'Email is in test mode'].filter(Boolean);
    view.innerHTML = `
      <div class="row"><h1>Seller leads</h1><span class="spacer"></span><a class="btn btn-g" href="/?site=1" target="_blank" rel="noopener">Preview new website ↗</a><button class="btn btn-p" id="newLead" type="button">+ Add a lead</button></div>
      ${setupMissing.length ? `<div class="card" style="border-color:#E0A21B;background:#FFF8E6"><strong>Setup left:</strong> ${setupMissing.map(esc).join(' · ')} — <a href="#/chad">see Chad settings</a></div>` : ''}
      <div class="stats">
        <div class="stat"><div class="n">${s.newLeads}</div><div class="l">New, not contacted yet</div></div>
        <div class="stat"><div class="n">${s.unread}</div><div class="l">With new messages</div></div>
        <div class="stat"><div class="n">${s.week}</div><div class="l">Leads this week (${s.month} in 30 days)</div></div>
        <div class="stat"><div class="n">${s.visitors}</div><div class="l">Website visitors, 30 days</div></div>
      </div>
      <div class="grid2">
        <div class="card"><h2>Upcoming calls</h2>${s.upcoming.length ? `<ul class="todo">${s.upcoming.map(a => `<li class="do"><a href="#/lead/${a.lead_id}">${esc(when(a.starts_at))} · ${esc(name(a))}<br><small class="muted">${esc(a.kind)} · ${esc(phone(a.phone))} · ${esc(a.address || '')}</small></a></li>`).join('')}</ul>` : '<p class="note">Nothing booked yet. Chad books calls into your open hours automatically.</p>'}
        ${s.tasks.length ? `<h2 style="margin-top:14px">To-do</h2><ul class="todo">${s.tasks.map(t => `<li><a href="#/lead/${t.lead_id}">${esc(t.title)}${t.due_at ? ` · <small>${esc(t.due_at)}</small>` : ''}<br><small class="muted">${esc(name(t))}</small></a></li>`).join('')}</ul>` : ''}</div>
        <div class="card"><h2>Where leads come from (30 days)</h2>
          ${s.sources.length ? `<table class="plain"><tr><th>Source</th><th>Leads</th><th>Booked or better</th></tr>${s.sources.map(r => `<tr><td>${esc(r.src || 'unknown')}</td><td>${r.n}</td><td>${r.good}</td></tr>`).join('')}</table>` : '<p class="note">No leads yet in the last 30 days.</p>'}
          <h3 style="margin-top:14px">Website visits by source</h3>
          ${s.visits.length ? `<table class="plain"><tr><th>Source</th><th>Visits</th><th>People</th></tr>${s.visits.map(r => `<tr><td>${esc(r.src)}</td><td>${r.views}</td><td>${r.people}</td></tr>`).join('')}</table>` : '<p class="note">No visits recorded yet.</p>'}
          <p class="note">Tip: add <code>?utm_source=tiktok</code> (or youtube, facebook, instagram) to the link in each social bio and post so you can see which one sends sellers.</p>
        </div>
      </div>
      <div class="card">
        <div class="row"><div class="tabs">${tab('unread', 'New messages')}${tab('open', 'Open')}${tab('all', 'All')}</div><span class="spacer"></span>
          <select id="scoreSel" aria-label="Filter by score"><option value="">Hot / Warm / Cold…</option>${j.scores.map(x => `<option value="${x}" ${view_ === 'score:' + x ? 'selected' : ''}>${esc(x)}${j.scoreCounts[x] ? ' (' + j.scoreCounts[x] + ')' : ''}</option>`).join('')}</select>
          <select id="stageSel" aria-label="Filter by stage"><option value="">Stage…</option>${j.stages.map(x => `<option ${view_ === 'stage:' + x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <input type="text" id="q" placeholder="Search name, phone, address" value="${esc(q || '')}" style="min-width:220px"></div>
        <div style="overflow-x:auto;margin-top:12px">${j.leads.length ? `<table class="plain"><tr><th>Who</th><th>Property</th><th>Score</th><th>Stage</th><th>From</th><th>Last message</th><th>Updated</th></tr>
          ${j.leads.map(l => `<tr style="cursor:pointer" data-go="${l.id}"><td><a href="#/lead/${l.id}"><strong>${esc(name(l))}</strong></a>${l.unread ? ` <span class="badge GO">${l.unread} new</span>` : ''}<br><small class="muted">${esc(phone(l.phone))}</small></td>
          <td>${esc(l.address || '—')}<br><small class="muted">${esc(l.problem || '')}</small></td><td>${scoreBadge(l.score) || '<small class="muted">—</small>'}</td><td>${stageBadge(l.stage)}</td><td>${esc(l.origin)}${l.source || l.heard_from ? `<br><small class="muted">${esc(l.heard_from || l.source)}</small>` : ''}</td>
          <td><small>${esc((l.last_msg || '').slice(0, 90))}</small></td><td><small>${esc(ago(l.updated_at))}</small></td></tr>`).join('')}</table>` : '<p class="note">No leads here yet.</p>'}</div>
      </div>`;
    view.querySelectorAll('[data-go]').forEach(tr => tr.addEventListener('click', e => { if (!e.target.closest('a')) location.hash = '#/lead/' + tr.dataset.go; }));
    $('#scoreSel').onchange = e => { location.hash = '#/leads/' + encodeURIComponent(e.target.value ? 'score:' + e.target.value : 'all'); };
    $('#stageSel').onchange = e => { location.hash = '#/leads/' + encodeURIComponent(e.target.value ? 'stage:' + e.target.value : 'all'); };
    $('#q').onkeydown = e => { if (e.key === 'Enter') location.hash = '#/leads/' + encodeURIComponent('all~' + e.target.value.trim()); };
    $('#newLead').onclick = () => newLeadForm();
  }

  function newLeadForm() {
    view.innerHTML = `<div class="card"><h1>Add a seller lead</h1><form id="nl" class="fields" style="margin-top:12px">
      ${[['first', 'First name'], ['last', 'Last name'], ['phone', 'Phone'], ['email', 'Email'], ['address', 'Property address'], ['city', 'City'], ['zip', 'ZIP'], ['problem', 'Problem (vacant, inherited…)']].map(([k, l]) => `<div class="field"><label for="f_${k}">${l}</label><input type="text" id="f_${k}" name="${k}"></div>`).join('')}
      <div class="field"><label for="f_origin">How they found you</label><select id="f_origin" name="origin">${['Manual', 'Mail / letter', 'Referral', 'Facebook', 'TikTok', 'YouTube', 'Instagram', 'Phone call', 'Door knock', 'Other'].map(x => `<option>${x}</option>`).join('')}</select></div>
      <div class="field"><label><input type="checkbox" class="check" name="consent_sms" value="1"> They agreed to get texts</label></div>
      <div class="row" style="grid-column:1/-1"><button class="btn btn-p" type="submit">Save lead</button><a class="btn btn-g" href="#/leads">Cancel</a></div></form></div>`;
    $('#nl').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); b.consent_sms = !!b.consent_sms; try { const r = await api('/api/leads', { method: 'POST', body: b }); location.hash = '#/lead/' + r.id; } catch (err) { toast(err.message); } };
  }

  // ---------- one lead ----------
  async function leadView(id) {
    const j = await api('/api/leads/' + id);
    const l = j.lead;
    let A = {}; try { A = JSON.parse(l.answers || '{}'); } catch (e) {}
    const field = (k, label, type = 'text') => `<div class="field"><label for="l_${k}">${label}</label><input type="${type}" id="l_${k}" data-k="${k}" value="${esc(l[k] || '')}"></div>`;
    const msgs = j.messages.map(m => {
      if (m.channel === 'system' && m.direction === 'internal') return `<li class="m-sys">${esc(m.body)} <small>${esc(when(m.at))}</small></li>`;
      const who = m.who === 'lead' ? name(l) : m.who === 'chad' ? 'Chad (AI)' : m.who === 'william' ? 'You' : 'System';
      let meta = {}; try { meta = JSON.parse(m.meta || '{}'); } catch (e) {}
      return `<li class="m-${m.direction} m-${m.channel}"><div class="m-head"><strong>${esc(who)}</strong> · ${esc(CH[m.channel] || 'Website')} · ${esc(when(m.at))}${meta.mode === 'simulated' ? ' · <em>test mode, not sent</em>' : ''}${meta.error ? ` · <span class="error">not sent: ${esc(meta.error)}</span>` : ''}</div><div class="m-body">${esc(m.body)}</div></li>`;
    }).join('');
    view.innerHTML = `
      <div class="dealhead"><a href="#/leads">← All leads</a><h1>${esc(name(l))}</h1>${scoreBadge(l.score)}${stageBadge(l.stage)}${l.dnc ? '<span class="badge PASS">Do not contact</span>' : ''}<span class="spacer"></span>
        ${l.phone ? `<a class="btn btn-g" href="tel:${esc(l.phone)}">Call ${esc(phone(l.phone))}</a>` : ''}
        ${l.deal_id ? `<a class="btn btn-d" href="#/deal/${l.deal_id}">Open house in offer system</a>` : `<button class="btn btn-d" id="toDeal" type="button">Send to offer system</button>`}</div>
      <div class="lead-grid">
        <div class="lead-side">
          <div class="card">
            <div class="field"><label for="l_stage">Stage</label><select id="l_stage" data-k="stage">${j.stages.map(s => `<option ${s === l.stage ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
            <div class="fields" style="margin-top:10px"><div class="field"><label for="l_score">Score</label><select id="l_score" data-k="score"><option value="">Not scored</option>${j.scores.map(s => `<option ${s === l.score ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
              <div class="field"><label for="l_topic">Their situation (website page)</label><select id="l_topic" data-k="topic"><option value="">—</option>${Object.entries(j.topics).map(([k, v]) => `<option value="${esc(k)}" ${k === l.topic ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div></div>
            <div class="row" style="margin-top:10px"><label class="row" style="gap:8px"><input type="checkbox" class="check" id="l_ai" ${l.ai_paused ? '' : 'checked'}> Chad answers this person</label></div>
            <p class="note">Turn off when you want to take over the conversation yourself.</p>
            <div class="fields" style="margin-top:10px">${field('first', 'First')}${field('last', 'Last')}${field('phone', 'Phone')}${field('email', 'Email', 'email')}</div>
            <div class="fields" style="margin-top:10px">${field('address', 'Property address')}${field('city', 'City')}${field('zip', 'ZIP')}${field('problem', 'Problem')}</div>
            <div class="fields" style="margin-top:10px">${field('condition', 'Condition')}${field('occupancy', 'Who lives there')}${field('timeline', 'Timeline')}${field('goal', 'Goal')}${field('value_est', 'Value (their guess)')}${field('mortgage_est', 'Owed')}</div>
            <div class="fields" style="margin-top:10px">${field('decision_makers', 'On title / decides')}${field('heard_from', 'Heard about us')}</div>
            <div class="field" style="margin-top:10px"><label for="l_notes">Notes</label><textarea id="l_notes" data-k="notes">${esc(l.notes || '')}</textarea></div>
            <div class="row" style="margin-top:10px"><label class="row" style="gap:8px"><input type="checkbox" class="check" id="l_consent" ${l.consent_sms ? 'checked' : ''}> OK to text</label><label class="row" style="gap:8px"><input type="checkbox" class="check" id="l_dnc" ${l.dnc ? 'checked' : ''}> Do not contact</label></div>
            <dl class="kv" style="margin-top:12px"><dt>Came from</dt><dd>${esc(l.origin)}${l.source ? ' · ' + esc(l.source) : ''}${l.campaign ? ' · ' + esc(l.campaign) : ''}</dd>
              ${l.landing ? `<dt>First page</dt><dd>${esc(l.landing)}</dd>` : ''}${l.matches ? `<dt>Options matched</dt><dd>${esc(l.matches)}</dd>` : ''}${A.repairs ? `<dt>Repairs</dt><dd>${esc(A.repairs)}</dd>` : ''}
              <dt>Added</dt><dd>${esc(when(l.created_at))}</dd><dt>Next auto follow-up</dt><dd>${l.next_followup_at ? esc(when(l.next_followup_at)) : 'none'}</dd>
              <dt>Booking link</dt><dd><input type="text" readonly value="${esc(j.bookUrl)}" data-selectall></dd></dl>
            <div class="row" style="margin-top:12px"><button class="btn btn-x" id="delLead" type="button">Delete lead</button></div>
          </div>
          <div class="card"><h2>Calls booked</h2>
            ${j.appointments.length ? `<ul class="hist">${j.appointments.map(a => `<li><strong>${esc(when(a.starts_at))}</strong> · ${esc(a.kind)} · ${esc(a.status)} <span class="row" style="gap:4px;display:inline-flex">${a.status === 'Booked' ? ['Done', 'No-show', 'Canceled'].map(s => `<button class="btn btn-g" style="min-height:30px;padding:0 8px" data-appt="${a.id}" data-st="${s}" type="button">${s}</button>`).join('') : ''}</span></li>`).join('')}</ul>` : '<p class="note">None yet.</p>'}
            <div class="row" style="margin-top:8px"><select id="slot" aria-label="Pick a time">${j.slots.map(s => `<option value="${esc(s.iso)}">${esc(s.label)}</option>`).join('')}</select>
              <select id="kind" aria-label="Kind"><option>Phone call</option><option>Property visit</option></select>
              <label class="row" style="gap:6px"><input type="checkbox" class="check" id="confirmAppt" checked> Send confirmation</label>
              <button class="btn btn-p" id="bookBtn" type="button">Book</button></div>
          </div>
          <div class="card"><h2>To-do</h2>
            <ul class="hist">${j.tasks.map(t => `<li><label class="row" style="gap:8px"><input type="checkbox" class="check" data-task="${t.id}" ${t.done ? 'checked' : ''}> ${t.done ? `<s>${esc(t.title)}</s>` : esc(t.title)} ${t.due_at ? `<small class="muted">${esc(t.due_at)}</small>` : ''}</label></li>`).join('') || '<li class="note">Nothing to do.</li>'}</ul>
            <div class="row" style="margin-top:8px"><input type="text" id="taskT" placeholder="e.g. Pull comps" style="flex:1"><input type="date" id="taskD"><button class="btn btn-g" id="taskBtn" type="button">Add</button></div>
          </div>
        </div>
        <div class="card lead-convo">
          <h2>Conversation</h2>
          <ul class="convo" id="convo">${msgs || '<li class="m-sys">No messages yet.</li>'}</ul>
          <div class="composer">
            <div class="tabs" role="tablist"><button class="tab on" data-mode="sms" type="button">Text</button><button class="tab" data-mode="email" type="button">Email</button><button class="tab" data-mode="note" type="button">Private note</button></div>
            <input type="text" id="subj" placeholder="Email subject" hidden>
            <textarea id="body" placeholder="Type a text message…" rows="4"></textarea>
            <div class="row"><button class="btn btn-p" id="sendBtn" type="button">Send text</button><button class="btn btn-g" id="draftBtn" type="button">✨ Draft a reply for me</button><span class="note" id="cnt"></span></div>
          </div>
        </div>
      </div>`;
    const c = $('#convo'); c.scrollTop = c.scrollHeight;
    view.querySelectorAll('[data-selectall]').forEach(i => i.addEventListener('focus', () => i.select()));
    // save edits
    const save = async patch => { try { await api('/api/leads/' + l.id, { method: 'PUT', body: patch }); toast('Saved'); } catch (e) { toast(e.message); } };
    view.querySelectorAll('[data-k]').forEach(el => el.addEventListener('change', () => save({ [el.dataset.k]: el.value }).then(() => { if (['stage', 'score'].includes(el.dataset.k)) leadView(l.id); })));
    $('#l_ai').onchange = e => save({ ai_paused: !e.target.checked });
    $('#l_consent').onchange = e => save({ consent_sms: e.target.checked });
    $('#l_dnc').onchange = e => save({ dnc: e.target.checked }).then(() => leadView(l.id));
    $('#delLead').onclick = async () => { const really = prompt(`Type DELETE to remove ${name(l)} and all their messages.`); if (really !== 'DELETE') return; await api('/api/leads/' + l.id, { method: 'DELETE' }); location.hash = '#/leads'; };
    const td = $('#toDeal'); if (td) td.onclick = async () => { try { const r = await api(`/api/leads/${l.id}/to-deal`, { method: 'POST' }); toast('Added to the offer system'); location.hash = '#/deal/' + r.dealId; } catch (e) { toast(e.message); } };
    view.querySelectorAll('[data-appt]').forEach(b => b.onclick = async () => { await api('/api/appointments/' + b.dataset.appt, { method: 'PUT', body: { status: b.dataset.st } }); leadView(l.id); });
    $('#bookBtn').onclick = async () => { try { const r = await api(`/api/leads/${l.id}/appointments`, { method: 'POST', body: { iso: $('#slot').value, kind: $('#kind').value, confirm: $('#confirmAppt').checked } }); toast('Booked ' + r.label); leadView(l.id); } catch (e) { toast(e.message); } };
    view.querySelectorAll('[data-task]').forEach(b => b.onchange = async () => { await api('/api/tasks/' + b.dataset.task, { method: 'PUT', body: { done: b.checked } }); leadView(l.id); });
    $('#taskBtn').onclick = async () => { try { await api(`/api/leads/${l.id}/tasks`, { method: 'POST', body: { title: $('#taskT').value, due_at: $('#taskD').value } }); leadView(l.id); } catch (e) { toast(e.message); } };
    // composer
    let mode = 'sms';
    const body = $('#body'), cnt = $('#cnt');
    const setMode = m => { mode = m; view.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); $('#subj').hidden = m !== 'email'; body.placeholder = m === 'sms' ? 'Type a text message…' : m === 'email' ? 'Type your email…' : 'Private note (only you see this)…'; $('#sendBtn').textContent = m === 'sms' ? 'Send text' : m === 'email' ? 'Send email' : 'Save note'; $('#draftBtn').hidden = m === 'note'; };
    view.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
    body.oninput = () => { cnt.textContent = mode === 'sms' && body.value ? `${body.value.length} characters` : ''; };
    if (!l.phone) setMode(l.email ? 'email' : 'note');
    $('#sendBtn').onclick = async () => {
      const t = body.value.trim(); if (!t) return toast('Type a message first');
      try {
        if (mode === 'note') await api(`/api/leads/${l.id}/note`, { method: 'POST', body: { body: t } });
        else { const r = await api(`/api/leads/${l.id}/${mode}`, { method: 'POST', body: { body: t, subject: $('#subj').value } }); toast(r.mode === 'live' ? 'Sent' : 'Saved (test mode — not actually sent)'); }
        leadView(l.id);
      } catch (e) { toast(e.message); }
    };
    $('#draftBtn').onclick = async () => { $('#draftBtn').disabled = true; try { const r = await api(`/api/leads/${l.id}/draft`, { method: 'POST', body: { channel: mode } }); body.value = r.draft; body.oninput(); } catch (e) { toast(e.message); } $('#draftBtn').disabled = false; };
  }

  // ---------- calendar ----------
  async function calendarView() {
    const j = await api('/api/calendar');
    const byDay = {};
    for (const a of j.appointments) { const k = new Date(a.starts_at).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); (byDay[k] = byDay[k] || []).push(a); }
    view.innerHTML = `<h1>Calendar</h1><p class="note">Calls Chad and the website booked for you, plus ones you added. Change your open hours in <a href="#/chad">Chad settings</a>.</p>
      ${Object.keys(byDay).length ? Object.entries(byDay).map(([d, list]) => `<div class="card"><h2>${esc(d)}</h2><table class="plain">${list.map(a => `<tr><td style="width:110px"><strong>${esc(new Date(a.starts_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))}</strong></td><td><a href="#/lead/${a.lead_id}">${esc(name(a))}</a><br><small class="muted">${esc(phone(a.phone))} · ${esc(a.address || '')}</small></td><td>${esc(a.kind)}</td><td>${esc(a.status)}</td><td><small class="muted">by ${esc(a.booked_by)}</small></td></tr>`).join('')}</table></div>`).join('') : '<div class="card"><p class="note">No calls booked yet.</p></div>'}`;
  }

  // ---------- Chad settings ----------
  async function chadView() {
    const j = await api('/api/crm/settings');
    const s = j.settings;
    const tog = (k, label, help) => `<label class="row" style="gap:10px;align-items:flex-start;margin:6px 0"><input type="checkbox" class="check" data-b="${k}" ${s[k] ? 'checked' : ''}><span><strong>${label}</strong>${help ? `<br><small class="muted">${help}</small>` : ''}</span></label>`;
    const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const base = j.webhookBase;
    view.innerHTML = `<h1>Chad — your AI answering service</h1>
      <p class="note">Chad answers your website chat, your business text line and your phone 24/7. He explains your five options, gets the seller's details, books calls into your calendar, and texts you when someone needs you. Every conversation lands on the lead's page.</p>
      <div class="grid2">
        <div class="card"><h2>Status</h2><dl class="kv">
          <dt>AI brain</dt><dd>${j.ai ? '✅ On (Claude)' : '⚠️ Basic script — add <code>ANTHROPIC_API_KEY</code> on Render for real conversations'}</dd>
          <dt>Texts &amp; calls</dt><dd>${j.sms === 'live' ? `✅ Connected (${esc(j.twilioNumber)})` : '⚠️ Not connected — add your Twilio keys on Render'}</dd></dl>
          <h3 style="margin-top:14px">Twilio phone number settings</h3>
          <p class="note">In Twilio → Phone Numbers → your number, paste these:</p>
          <dl class="kv"><dt>A call comes in</dt><dd><code>${esc(base)}/api/twilio/voice</code> (POST)</dd><dt>Call status changes</dt><dd><code>${esc(base)}/api/twilio/voice/status</code> (POST)</dd><dt>A message comes in</dt><dd><code>${esc(base)}/api/twilio/sms</code> (POST)</dd></dl>
        </div>
        <div class="card"><h2>Try Chad</h2><p class="note">Talk to him like a seller would. Nothing here is saved.</p>
          <div class="tabs" style="margin:8px 0">${['chat', 'sms', 'voice'].map((c, i) => `<button class="tab ${i ? '' : 'on'}" data-tc="${c}" type="button">${{ chat: 'Website chat', sms: 'Text', voice: 'Phone' }[c]}</button>`).join('')}</div>
          <ul class="convo" id="tlog" style="max-height:260px"></ul>
          <div class="row"><input type="text" id="tin" placeholder="e.g. I inherited my mom's house and it needs a roof" style="flex:1"><button class="btn btn-p" id="tsend" type="button">Send</button><button class="btn btn-g" id="treset" type="button">Start over</button></div>
        </div>
      </div>
      <div class="card"><h2>What Chad does</h2>
        ${tog('aiChat', 'Answer the website chat', 'The "Questions? Chat now" button on every page.')}
        ${tog('aiSms', 'Answer texts', 'Replies to anyone who texts your business number.')}
        ${tog('aiVoice', 'Answer phone calls', 'Off = calls ring straight to your cell.')}
        ${tog('speedToLead', 'Text new website leads right away', 'Within a minute of the form (after 9 AM if it comes in overnight). Only if they checked the text box.')}
        ${tog('transferCalls', 'Put callers through to me', 'When a caller insists on William, or it\'s urgent, during your open hours.')}
        ${tog('sendResources', 'Send the matching website page after each call', 'Chad picks the page for their situation (inherited, behind on payments, bad tenant...) and sends it with their booking link. Email now; text too once texting is on.')}
        ${tog('smsReady', 'Texting is approved', 'Turn on once Twilio says your texting campaign is approved. Then Chad offers to text links on calls instead of asking for an email.')}
        ${tog('followups', 'Automatic follow-ups', 'Texts and emails to leads who go quiet. Stops when they reply, book, or you change the stage.')}
        <h3 style="margin-top:12px">Alerts to you</h3>
        ${tog('alertSms', 'Text me', '')}${tog('alertEmail', 'Email me', '')}
        ${tog('callMeHot', 'Phone me about Hot leads', 'When Chad scores a lead Hot (and didn\'t already put them through to you), he calls your cell, reads you the summary, and you press 1 to be connected to the seller.')}
        <div class="fields" style="margin-top:8px"><div class="field"><label for="cms">Phone me from</label><input type="text" id="cms" value="${esc(s.callMeStart || '08:00')}"></div><div class="field"><label for="cme">until</label><input type="text" id="cme" value="${esc(s.callMeEnd || '21:00')}"></div></div>
        <div class="fields" style="margin-top:8px"><div class="field"><label for="cell">Your cell (alerts and transfers)</label><input type="text" id="cell" value="${esc(s.williamCell)}"></div></div>
      </div>
      <div class="card"><h2>Hours for booked calls</h2>
        <div class="row">${DAYS.map((d, i) => `<label class="row" style="gap:6px"><input type="checkbox" class="check" data-day="${i}" ${s.days.includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div>
        <div class="fields" style="margin-top:10px"><div class="field"><label for="hs">From</label><input type="text" id="hs" value="${esc(s.start)}"></div><div class="field"><label for="he">To</label><input type="text" id="he" value="${esc(s.end)}"></div>
          <div class="field"><label for="slm">Minutes per call</label><input type="number" id="slm" value="${s.slotMinutes}"></div><div class="field"><label for="mnh">Hours of notice</label><input type="number" id="mnh" value="${s.minNoticeHours}"></div><div class="field"><label for="dah">Days ahead</label><input type="number" id="dah" value="${s.daysAhead}"></div></div>
        <p class="note">Next open times: ${j.slots.map(x => esc(x.label)).join(' · ') || 'none'}</p>
      </div>
      <div class="card"><h2>Chad's phone voice</h2>
        <p class="note">Natural voices sound much less like a computer. Pick one, press "Call me" to hear it on your cell, then Save settings.</p>
        <div class="fields"><div class="field"><label for="voice">Voice</label><select id="voice">${(j.voices || []).map(v => `<option value="${esc(v.id)}" ${v.id === s.voice ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div></div>
        <div class="row" style="margin-top:8px"><button class="btn btn-g" id="hearOne" type="button">Call me with this voice</button><button class="btn btn-g" id="hearAll" type="button">Call me with all the voices</button></div>
      </div>
      <div class="card"><h2>What Chad says</h2>
        <div class="field"><label for="greet">Phone greeting</label><textarea id="greet">${esc(s.greeting)}</textarea></div>
        <div class="field" style="margin-top:10px"><label for="know">Extra things Chad should know</label><textarea id="know" rows="5" placeholder="e.g. I'm out of town Dec 20–27. We don't buy mobile homes. Mention our 7363 Wilder Ave project.">${esc(s.knowledge)}</textarea></div>
      </div>
      <div class="card"><h2>Follow-up messages</h2><p class="note">Day = days after the lead came in. Words in {curly brackets} fill in automatically: {first}, {address}, {link} (their booking page).</p>
        <div id="fus">${s.followupSteps.map((f, i) => fuRow(f, i)).join('')}</div>
        <button class="btn btn-g" id="addFu" type="button">+ Add a step</button>
      </div>
      <div class="row"><button class="btn btn-p btn-big" id="saveChad" type="button">Save settings</button></div>`;
    $('#fus').addEventListener('click', e => { const b = e.target.closest('[data-rmfu]'); if (b) b.closest('.fu').remove(); });
    $('#addFu').onclick = () => { $('#fus').insertAdjacentHTML('beforeend', fuRow({ day: 45, channel: 'sms', text: '' }, $('#fus').children.length)); };
    const hear = async voice => { try { const r = await api('/api/crm/voice-sample', { method: 'POST', body: { voice } }); toast(r.ok ? 'Calling your cell now…' : (r.error || 'Could not call')); } catch (e) { toast(e.message); } };
    $('#hearOne').onclick = () => hear($('#voice').value);
    $('#hearAll').onclick = () => hear('');
    $('#saveChad').onclick = async () => {
      const b = {};
      view.querySelectorAll('[data-b]').forEach(x => b[x.dataset.b] = x.checked);
      b.williamCell = $('#cell').value; b.days = [...view.querySelectorAll('[data-day]')].filter(x => x.checked).map(x => +x.dataset.day);
      b.start = $('#hs').value; b.end = $('#he').value; b.callMeStart = $('#cms').value; b.callMeEnd = $('#cme').value; b.slotMinutes = $('#slm').value; b.minNoticeHours = $('#mnh').value; b.daysAhead = $('#dah').value;
      b.greeting = $('#greet').value; b.knowledge = $('#know').value; b.voice = $('#voice').value;
      b.followupSteps = [...view.querySelectorAll('.fu')].map(r => ({ day: r.querySelector('[data-f=day]').value, channel: r.querySelector('[data-f=channel]').value, subject: r.querySelector('[data-f=subject]').value, text: r.querySelector('[data-f=text]').value }));
      try { await api('/api/crm/settings', { method: 'POST', body: b }); toast('Saved'); chadView(); } catch (e) { toast(e.message); }
    };
    let tchan = 'chat', hist = [];
    const tlog = $('#tlog');
    const addT = (who, t) => { tlog.insertAdjacentHTML('beforeend', `<li class="m-${who === 'me' ? 'in' : 'out'}"><div class="m-body">${esc(t)}</div></li>`); tlog.scrollTop = tlog.scrollHeight; };
    view.querySelectorAll('[data-tc]').forEach(b => b.onclick = () => { tchan = b.dataset.tc; view.querySelectorAll('[data-tc]').forEach(x => x.classList.toggle('on', x === b)); hist = []; tlog.innerHTML = ''; if (tchan === 'voice') addT('bot', s.greeting); });
    $('#treset').onclick = () => { hist = []; tlog.innerHTML = ''; };
    const send = async () => { const t = $('#tin').value.trim(); if (!t) return; $('#tin').value = ''; addT('me', t); hist.push({ role: 'user', content: t }); try { const r = await api('/api/crm/test-chad', { method: 'POST', body: { channel: tchan, history: hist } }); hist.push({ role: 'assistant', content: r.reply }); addT('bot', r.reply); } catch (e) { toast(e.message); } };
    $('#tsend').onclick = send; $('#tin').onkeydown = e => { if (e.key === 'Enter') send(); };
  }
  function fuRow(f, i) {
    return `<div class="fu card" style="padding:12px;margin-bottom:10px"><div class="row"><label class="row" style="gap:6px">Day <input type="number" data-f="day" value="${esc(f.day)}" style="width:80px"></label>
      <select data-f="channel"><option value="sms" ${f.channel === 'sms' ? 'selected' : ''}>Text</option><option value="email" ${f.channel === 'email' ? 'selected' : ''}>Email</option></select>
      <input type="text" data-f="subject" placeholder="Email subject" value="${esc(f.subject || '')}" style="flex:1">
      <button class="btn btn-x" type="button" data-rmfu>Remove</button></div>
      <textarea data-f="text" style="width:100%;margin-top:8px" rows="${f.channel === 'email' ? 5 : 2}">${esc(f.text)}</textarea></div>`;
  }

  // ---------- blog ----------
  async function blogView(slug) {
    const j = await api('/api/site/posts');
    if (slug !== undefined) {
      const p = j.posts.find(x => x.slug === decodeURIComponent(slug)) || { title: '', category: 'Options & Education', date: new Date().toISOString().slice(0, 10), desc: '', cta: '', body: '', published: 1 };
      const fromFile = p.slug && !p.fromDb;
      view.innerHTML = `<a href="#/blog">← All posts</a><div class="card"><h1>${p.slug ? 'Edit post' : 'New blog post'}</h1>
        ${fromFile ? '<p class="note">This post came over from your old site. Saving here makes an editable copy that replaces it.</p>' : ''}
        <form id="pf" class="fields" style="margin-top:10px">
          <div class="field" style="grid-column:1/-1"><label for="p_title">Title</label><input type="text" id="p_title" name="title" value="${esc(p.title)}" required></div>
          <div class="field"><label for="p_cat">Category</label><select id="p_cat" name="category">${['Options & Education', 'Local Problem-Solving'].map(c => `<option ${c === p.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
          <div class="field"><label for="p_date">Date</label><input type="text" id="p_date" name="date" value="${esc(p.date)}" placeholder="YYYY-MM-DD"></div>
          <div class="field" style="grid-column:1/-1"><label for="p_desc">Short summary (shows on Google and the blog page)</label><input type="text" id="p_desc" name="desc" value="${esc(p.desc)}" maxlength="300"></div>
          <div class="field" style="grid-column:1/-1"><label for="p_body">Article</label><textarea id="p_body" name="body" rows="18" placeholder="Write normally. Start a line with ## for a heading, - for a bullet, > for a quote.">${esc(p.body)}</textarea></div>
          <div class="field" style="grid-column:1/-1"><label for="p_cta">Closing line before the button</label><input type="text" id="p_cta" name="cta" value="${esc(p.cta || '')}" placeholder="e.g. Got a vacant house? Run a free Property Review and see your options."></div>
          <label class="row" style="gap:8px"><input type="checkbox" class="check" name="published" ${p.published === 0 ? '' : 'checked'}> Published</label>
          <div class="row" style="grid-column:1/-1"><button class="btn btn-p" type="submit">Save post</button>${p.fromDb ? '<button class="btn btn-x" type="button" id="delPost">Delete</button>' : ''}</div>
        </form></div>`;
      $('#pf').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); b.published = !!b.published; b.slug = p.slug; try { const r = await api('/api/site/posts', { method: 'POST', body: b }); toast('Saved: ' + r.url); location.hash = '#/blog'; } catch (err) { toast(err.message); } };
      const d = $('#delPost'); if (d) d.onclick = async () => { if (prompt('Type DELETE to remove this post.') !== 'DELETE') return; await api('/api/site/posts/' + encodeURIComponent(p.slug), { method: 'DELETE' }); location.hash = '#/blog'; };
      return;
    }
    view.innerHTML = `<div class="row"><h1>Blog</h1><span class="spacer"></span><a class="btn btn-p" href="#/blog/">+ New post</a></div>
      <p class="note">Posts show on freepropertyreview.com/blog and the home page. Two a week keeps Google interested.</p>
      <div class="card"><table class="plain"><tr><th>Post</th><th>Date</th><th></th></tr>${j.posts.map(p => `<tr><td><strong>${esc(p.title)}</strong>${p.published === 0 ? ' <span class="badge muted">Draft</span>' : ''}<br><small class="muted">${esc(p.category)}</small></td><td>${esc(p.date)}</td><td><a href="#/blog/${encodeURIComponent(p.slug)}">Edit</a></td></tr>`).join('')}</table></div>`;
  }

  Object.assign(routes, { blog: blogView, leads: leadsView, lead: leadView, calendar: calendarView, chad: chadView });
  if (/^#\/(leads|lead|calendar|chad|blog)\b/.test(location.hash)) route();
})();
