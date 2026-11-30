// Free Property Review back office — plain-language deal board.
const $ = s => document.querySelector(s);
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => (n == null || isNaN(n) ? '—' : '$' + Math.round(n).toLocaleString('en-US'));
const pct = n => (n == null ? '—' : Math.round(n * 100) + '%');
const LABEL = { GO: 'Ready to make an offer', CHECK: 'Needs a check first', PASS: 'Skip' };
const ICON = { GO: '●', CHECK: '●', PASS: '●' };

async function api(url, opts = {}) {
  const o = { ...opts };
  if (o.body && !(o.body instanceof FormData)) { o.headers = { 'Content-Type': 'application/json' }; o.body = JSON.stringify(o.body); }
  const r = await fetch(url, o);
  if (r.status === 401) { location.href = '/login.html'; return {}; }
  const j = await r.json().catch(() => ({ ok: false, error: 'Unexpected response' }));
  if (!j.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3500); }
const resTone = r => r === 'Clear' ? 'GO' : r === '1,000 ft OK only' ? 'CHECK' : r === 'Too close' ? 'PASS' : 'muted';
const gmaps = (addr, what) => 'https://www.google.com/maps/search/' + encodeURIComponent(`${what} near ${addr}`);
const tip = (word, text) => `<span class="tip" title="${esc(text)}">${esc(word)}</span>`;

// ---------- router ----------
const routes = {
  '': home, deals, week, deal, add, settings, guide, template, sign: signView, rentals: rentalsView
};
async function route() {
  const [, name = '', arg] = location.hash.replace(/^#\/?/, '#/').split('/');
  document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === (name || 'home')));
  try { await (routes[name] || home)(arg); } catch (e) { view.innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`; }
  view.focus({ preventScroll: true });
}
window.addEventListener('hashchange', route);
$('#logout').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); location.href = '/login.html'; };

// ---------- home ----------
async function home() {
  const s = await api('/api/summary');
  $('#mode').textContent = s.mode === 'live' ? 'Email: live' : 'Email: test mode';
  $('#mode').className = 'mode ' + s.mode;
  const goalPct = Math.min(100, Math.round(100 * s.sentThisWeek / (s.weeklyGoal || 1)));
  view.innerHTML = `
    <h1>Good to see you, William</h1>
    <div class="piles">
      <a class="pile GO" href="#/deals/GO"><span class="n">${s.piles.GO}</span><span class="t">Ready to make an offer</span><span class="s">Every check passed</span></a>
      <a class="pile CHECK" href="#/deals/CHECK"><span class="n">${s.piles.CHECK}</span><span class="t">Needs a check first</span><span class="s">Finish a step, then decide</span></a>
      <a class="pile PASS" href="#/deals/PASS"><span class="n">${s.piles.PASS}</span><span class="t">Skip these</span><span class="s">Fails a rule</span></a>
    </div>
    <div class="stats">
      <div class="stat"><div class="n">${s.sentThisWeek} of ${s.weeklyGoal}</div><div class="l">Offers sent this week</div><div class="bar"><i style="width:${goalPct}%"></i></div></div>
      <div class="stat"><div class="n">${s.pickedThisWeek}</div><div class="l">Houses picked for this week · <a href="#/week">open</a></div></div>
      <div class="stat"><div class="n">${s.underContract} of ${s.cogoMax}</div><div class="l">Under contract (Cogo funds up to ${s.cogoMax} at once)</div></div>
    </div>
    <section class="card"><h2>Today</h2>
      ${s.today.length ? `<ul class="todo" style="margin-top:10px">${s.today.map(t => `<li class="${t.tone}"><a href="#/deal/${t.id}">${esc(t.text)}</a></li>`).join('')}</ul>` : '<p class="note" style="margin-top:8px">Nothing due today. Pick this week\'s houses from the green pile.</p>'}
    </section>`;
}

// ---------- cards ----------
function card(d) {
  const e = d.eval;
  return `<a class="deal ${e.decision}" href="#/deal/${d.id}">
    <div class="row"><span class="badge ${e.decision}">${ICON[e.decision]} ${e.decision === 'GO' ? 'GO' : e.decision === 'CHECK' ? 'CHECK' : 'SKIP'}</span>
      ${d.picked_week ? '<span class="tag week">This week</span>' : ''}<span class="tag">${esc(d.status)}</span></div>
    <h3>${esc(d.address)}</h3>
    <div class="three">
      <div><b>${money(d.list_price)}</b><span>Asking price</span></div>
      <div><b>${money(e.maxOffer)}</b><span>Most we'll pay</span></div>
      <div><b>${money(d.arv)}</b><span>Worth after fixing</span></div>
    </div>
    <p class="why">${esc(e.why)}</p>
    <p class="why muted">${esc(e.residentFit)}</p>
    <span class="next">Next: ${esc(e.next.label)} →</span>
  </a>`;
}
async function deals(pile = 'GO') {
  const { deals } = await api('/api/deals?pile=' + encodeURIComponent(pile));
  view.innerHTML = `
    <div class="row"><h1>Houses</h1><span class="spacer"></span><a class="btn btn-g" href="#/add">+ Add houses</a></div>
    <div class="tabs">${['GO', 'CHECK', 'PASS'].map(p => `<a class="tab ${p === pile ? 'on' : ''}" href="#/deals/${p}">${LABEL[p]}</a>`).join('')}<a class="tab ${pile === 'week' ? 'on' : ''}" href="#/week">This week</a></div>
    ${deals.length ? `<div class="cards">${deals.map(card).join('')}</div>` : '<div class="card"><p class="note">No houses here right now.</p></div>'}`;
}

// ---------- this week ----------
async function week() {
  const { deals } = await api('/api/deals?pile=week');
  const step = d => {
    const has = k => d.docs.includes(k);
    return [
      ['Contract built', has('contract') || has('signed_contract') || d.contract_signed],
      ['Proof of funds attached', has('pof')],
      ['Signed', !!d.contract_signed],
      ['Sent to agent', !!d.offer_sent_at]
    ];
  };
  view.innerHTML = `
    <div class="row"><h1>This week's offers</h1><span class="spacer"></span><span class="muted">${deals.length} of 5 picked</span></div>
    <p class="note">Pick up to 5 houses from the green pile. For each one: build the contract, attach the Cogo proof of funds, sign, and send. The back office emails the agent and schedules the follow-ups.</p>
    ${deals.length ? `<div class="card"><table class="plain"><thead><tr><th>House</th><th>Most we'll pay</th><th>Contract</th><th>Proof of funds</th><th>Signed</th><th>Sent</th><th></th></tr></thead><tbody>
      ${deals.map(d => `<tr><td><b>${esc(d.address)}</b><br><span class="badge ${d.eval.decision}">${d.eval.decision}</span></td><td>${money(d.eval.price)}</td>
        ${step(d).map(([l, v]) => `<td aria-label="${l}">${v ? '✅' : '⬜'}</td>`).join('')}
        <td><a class="btn btn-d" href="#/deal/${d.id}">${esc(d.eval.next.label)}</a></td></tr>`).join('')}
    </tbody></table></div>` : '<div class="card"><p class="note">Nothing picked yet. Open a green house and press "Pick it for this week".</p></div>'}`;
}

// ---------- deal page ----------
async function deal(id) {
  const j = await api('/api/deals/' + id);
  const d = j.deal, e = d.eval, C = j.choices;
  const docs = j.documents, has = k => docs.some(x => x.kind === k);
  const done = {
    residency: d.use_for === 'Other use' || d.residency !== 'Not checked',
    verify: d.use_for === 'Other use' || !!d.residency_verified,
    comps: !!d.comps_basis && !d.comps_weak,
    realtor: d.realtor_check === 'Active – matches',
    pick: !!d.picked_week,
    contract: has('contract') || has('signed_contract'),
    pof: has('pof'),
    sign: !!d.contract_signed,
    send: !!d.offer_sent_at,
    executed: !!d.executed,
    dotloop: !!d.in_dotloop
  };
  const hasCob = j.templates.some(t => t.kind === 'cobroker') && !j.fsbo;
  const lastOffer = j.emails.find(x => x.kind === 'offer');
  const chipTone = st => ['bounced', 'failed', 'marked as spam'].includes(st) ? 'PASS' : ['delivered', 'opened', 'clicked'].includes(st) ? 'GO' : 'CHECK';
  const chipText = st => ({ sent: 'Sent (waiting for delivery)', simulated: 'Test mode (not emailed)', delivered: '✓ Delivered', opened: '✓ Opened', clicked: '✓ Opened the link', delayed: 'Delayed', bounced: '✗ Bounced', failed: '✗ Failed', 'marked as spam': '✗ Marked as spam' }[st] || st || 'Sent');
  const offerChip = () => lastOffer ? `<span class="badge ${chipTone(lastOffer.status)}">${esc(chipText(lastOffer.status))}</span> <span class="muted">to ${esc(lastOffer.to_email)} · ${esc(lastOffer.at.slice(0, 16))}</span>` : `<span class="muted">Sent ${esc(d.offer_sent_at.slice(0, 10))}</span>`;
  const now = e.next.step;
  const fullAddr = `${d.address}, ${d.city || 'Jacksonville'}, FL ${d.zip || ''}`;
  const stepRow = (key, title, action) => `<li class="${done[key] ? 'done' : now === key ? 'now' : ''}"><span class="t">${title}</span>${action || ''}</li>`;
  const sel = (k, vals) => `<select data-f="${k}">${vals.map(v => `<option ${v === d[k] ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;

  view.innerHTML = `
    <p class="no-print"><a href="#/deals/${e.decision}">← Back to houses</a></p>
    <div class="dealhead"><h1>${esc(d.address)}</h1><span class="badge ${e.decision}">${e.decision === 'PASS' ? 'SKIP' : e.decision}</span>${d.picked_week ? '<span class="tag week">This week</span>' : ''}</div>
    <p class="why" style="font-size:17px">${esc(e.why)}</p>
    <label class="row fsbo-toggle"><input type="checkbox" class="check" data-b="fsbo" ${j.fsbo ? 'checked' : ''}> <b>For sale by owner</b> <span class="muted">(no agent: the owner signs directly, no co-broker agreement)</span></label>
    <p class="muted" style="margin:0">Who can live here: <b>${esc(e.residentFit)}</b> · Use: <b>${esc(d.use_for)}</b>${d.listing_url ? ` · <a href="${esc(d.listing_url)}" target="_blank" rel="noopener">See the house</a>` : ''} · <a href="https://www.realtor.com/realestateandhomes-search/${encodeURIComponent(d.address + ' ' + (d.zip || ''))}" target="_blank" rel="noopener">Check realtor.com</a></p>

    <div class="three" style="max-width:640px">
      <div><b>${money(d.list_price)}</b><span>Asking price</span></div>
      <div><b>${money(e.maxOffer)}</b><span>${tip('Most we\'ll pay', '65% of what it will be worth after fixing, minus repairs, never more than asking')}</span></div>
      <div><b>${money(d.arv)}</b><span>${tip('Worth after fixing', 'What similar fixed-up homes nearby sold for')}</span></div>
    </div>

    <div class="grid2">
      <section class="card"><h2>Checklist</h2>
        <ul class="checklist" style="margin-top:10px">${e.checks.map(c => `<li class="${c.ok ? 'ok' : ''}"><span class="ic">${c.ok ? '✓' : ''}</span><div><b>${esc(c.label)}</b><small>${esc(c.how)}</small></div></li>`).join('')}</ul>
      </section>
      <section class="card"><h2>The money</h2>
        <dl class="kv" style="margin-top:10px">
          <dt>Repairs (${esc(d.repair_level)})</dt><dd>${money(e.repairs)}</dd>
          <dt>We'd pay</dt><dd>${money(e.price)}${d.agreed_price ? ' (agreed price)' : ''}</dd>
          <dt>${tip('Cogo will lend', '70% of the value after fixing')}</dt><dd>${money(e.cogoMax)}</dd>
          <dt>Closing costs (5%)</dt><dd>${money(e.closing)}</dd>
          <dt>${tip('Money left over', 'Cogo loan minus price, repairs and closing. Below zero means bringing our own cash.')}</dt><dd style="color:${e.financed ? 'var(--go)' : 'var(--pass)'}">${money(e.leftOver)} ${e.financed ? '· 100% financed' : '· NOT fully financed'}</dd>
          <dt>${tip('Refinance at 6 months', '75% of the value after fixing')}</dt><dd>${money(e.refiLoan)} → ${money(e.cashBack)} back</dd>
          <dt>Offer as % of asking</dt><dd>${pct(e.pctList)}</dd>
        </dl>
      </section>
    </div>

    <section class="card"><h2>Make the offer — step by step</h2>
      <ol class="steps" style="margin-top:12px">
        ${stepRow('residency', 'Residency check (distance from schools, parks, daycares)', `<span class="badge ${resTone(d.residency)}">${esc(d.residency)}</span><button class="btn ${d.residency === 'Not checked' ? 'btn-d' : 'btn-g'}" data-act="radius">${d.residency === 'Not checked' ? 'Run radius check' : 'Run again'}</button><a class="btn btn-g" href="${gmaps(fullAddr, 'schools')}" target="_blank" rel="noopener">See on Google Maps</a>`)}
        ${stepRow('verify', 'You verify the address with JSO or probation', d.use_for === 'Other use' ? '<span class="muted">Not needed</span>' : `<label class="row"><input type="checkbox" class="check" data-b="residency_verified" ${d.residency_verified ? 'checked' : ''}> Verified</label>`)}
        ${stepRow('comps', 'Similar homes that sold nearby back up the value', d.comps_weak ? '<span class="muted">Comps weak — confirm by hand</span>' : '')}
        ${stepRow('realtor', 'Still for sale on realtor.com (same day)', sel('realtor_check', C.realtor_check))}
        ${stepRow('pick', 'Pick it for this week', `<button class="btn ${d.picked_week ? 'btn-g' : 'btn-d'}" data-act="pick">${d.picked_week ? 'Remove from this week' : 'Pick it for this week'}</button>`)}
        ${stepRow('contract', 'Build the offer papers (contract' + (hasCob ? ' + co-broker agreement' : '') + ')', j.templates.some(t => t.kind === 'contract') ? `<button class="btn ${done.contract ? 'btn-g' : 'btn-d'}" data-act="build" ${d.offer_sent_at ? 'disabled' : ''}>${done.contract ? 'Build again' : 'Build the papers'}</button>` : '<a class="btn btn-g" href="#/settings">Add the blank contract in Settings</a>')}
        ${stepRow('pof', 'Attach the Cogo proof of funds', `${j.hasDefaultPof ? '<button class="btn btn-d" data-act="pof">Use my Cogo letter</button>' : ''}<label class="btn btn-g">Upload<input type="file" hidden data-up="pof" accept=".pdf"></label>`)}
        ${stepRow('sign', 'Review & sign', `<a class="btn ${done.sign ? 'btn-g' : 'btn-d'}" href="#/sign/${d.id}">${done.sign ? 'See signed papers' : 'Review & sign'}</a>`)}
        ${stepRow('send', `Send to the ${j.fsbo ? 'owner' : 'agent'} (cover letter + signed papers + proof of funds) <button class="btn btn-g" data-act="tocover" style="min-height:28px;padding:0 10px">See / edit cover letter</button>`, d.offer_sent_at ? `${offerChip()} <button class="btn btn-g" data-act="again">Send again</button>` : `<button class="btn btn-p" data-act="send" ${done.sign && done.pof ? '' : 'disabled'}>Send to ${j.fsbo ? 'the owner' : esc(d.agent_name || 'agent')}</button>`)}
        ${stepRow('executed', 'Seller signs (online link, or upload the copy signed both sides)', `<label class="btn ${done.executed ? 'btn-g' : 'btn-d'}">${done.executed ? 'Replace' : 'Upload'}<input type="file" hidden data-up="executed_contract" accept=".pdf"></label>`)}
        ${stepRow('dotloop', 'Put it in dotloop for the broker', `${d.loop_url ? `<a class="btn btn-g" href="${esc(d.loop_url)}" target="_blank" rel="noopener">Open dotloop</a>` : ''}<label class="row"><input type="checkbox" class="check" data-b="in_dotloop" ${d.in_dotloop ? 'checked' : ''} ${done.executed ? '' : 'disabled'}> Done</label>`)}
      </ol>
      <p class="note" style="margin-top:10px">Status: ${sel('status', C.status)}</p>
    </section>

    <section class="card" id="coverCard"><h2>Cover letter</h2>
      <p class="note" style="margin:6px 0 10px">This page goes first with the offer (${j.fsbo ? 'for sale by owner version' : 'listing agent version'}). The "offer at a glance" box, your disclosure and signature block fill in by themselves. Change the wording below or add your own section, then press Save and Preview.</p>
      <div id="coverForm"><p class="note">Loading…</p></div>
    </section>

    <section class="card"><h2>Seller signs online</h2>
      <p class="note" style="margin:6px 0 10px">${j.fsbo ? 'For sale by owner: the owner gets a private link and signs on their phone. No email for the owner? Press "Make signing link" and text it.' : 'Listed with an agent: the agent gets a private link to review your contract, then sends it to the seller from there. The seller signs on their phone. The listing broker signs the co-broker agreement with their own link.'}</p>
      ${j.signRequests.length ? `<table class="plain"><tbody>${j.signRequests.map(r => {
        const expired = r.status === 'pending' && new Date(r.expires_at) < new Date();
        const st = r.status === 'signed' ? `✅ Signed by ${esc(r.signer_name)} ${esc((r.signed_at || '').slice(0, 10))}` : r.status === 'void' ? 'Cancelled' : expired ? 'Expired' : r.viewed_at ? '👀 Opened, not signed yet' : 'Waiting';
        const who = r.party === 'seller' ? `Seller${r.signer_hint ? ' (' + esc(r.signer_hint) + ', sent by agent)' : ''} · signs contract` : r.party === 'listing agent' ? 'Listing agent · reviews, then sends to seller' : 'Listing broker · signs co-broker agreement';
        const st2 = r.party === 'listing agent' && r.status === 'pending' ? (j.signRequests.some(x => x.party === 'seller' && x.signer_hint) ? '✅ Sent to seller' : r.viewed_at ? '👀 Opened, not sent to seller yet' : 'Waiting for agent') : st;
        return `<tr><td><b>${who}</b><br><span class="muted">${st2}</span></td>
          <td style="text-align:right">${r.status === 'pending' && !expired ? `<button class="btn btn-g" data-copy="${esc(r.url)}">Copy link</button> <button class="btn btn-x" data-void="${r.id}">Cancel</button>` : ''}</td></tr>`;
      }).join('')}</tbody></table>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn btn-d" data-act="links" ${d.contract_signed ? '' : 'disabled'}>Make signing link</button>${d.contract_signed ? '' : '<span class="muted">Sign the papers first.</span>'}</div>
    </section>

    <div class="grid2">
      <section class="card"><h2>Similar homes that sold</h2>
        <p class="note" style="margin:6px 0 10px">${esc(d.comps_basis || 'No comps yet.')}</p>
        ${[d.comp1, d.comp2, d.comp3].filter(Boolean).map(c => `<p class="comp">🏠 Fixed up · ${esc(c)}</p>`).join('')}
        ${d.asis_comp ? `<p class="comp">🔨 Sold as-is · ${esc(d.asis_comp)}</p>` : ''}
      </section>
      <section class="card"><h2>Residency check</h2>
        <p class="note" style="margin:6px 0 10px"><span class="badge ${resTone(d.residency)}">${esc(d.residency)}</span> ${esc(d.residency_note || 'Not checked yet. Press "Run radius check" in step 1.')}</p>
        <p class="note">Look around on Google Maps: <a href="${gmaps(fullAddr, 'schools')}" target="_blank" rel="noopener">schools</a> · <a href="${gmaps(fullAddr, 'daycare')}" target="_blank" rel="noopener">daycares</a> · <a href="${gmaps(fullAddr, 'parks and playgrounds')}" target="_blank" rel="noopener">parks &amp; playgrounds</a></p>
        <p class="note">Florida: registered offenders must live at least 1,000 ft from schools, child care, parks and playgrounds. Jacksonville: sexual predators 2,500 ft.</p>
      </section>
    </div>

    <section class="card"><h2>Details</h2>
      <div class="fields" style="margin-top:10px">
        ${[['list_price', 'Asking price'], ['arv', 'Worth after fixing'], ['sqft', 'Square feet'], ['agreed_price', 'Agreed price (if countered)']].map(([k, l]) => `<div class="field"><label>${l}</label><input type="number" data-f="${k}" value="${d[k] ?? ''}"></div>`).join('')}
        <div class="field"><label>Repair level</label>${sel('repair_level', C.repair_level)}</div>
        <div class="field"><label>Use</label>${sel('use_for', C.use_for)}</div>
        <div class="field"><label>Residency result</label>${sel('residency', C.residency)}</div>
        ${[['seller_name', 'Seller name'], ['county', 'County (blank = Duval)'], ['cobroker_fee', 'Co-broker fee (blank = default)'], ['arv_contingency', 'ARV contingency (blank = worth after fixing)'], ['legal_desc', 'Legal description'], ['agent_name', 'Listing agent'], ['agent_office', 'Listing brokerage'], ['agent_email', 'Agent email'], ['agent_phone', 'Agent phone'], ['mls', 'MLS #'], ['parcel', 'Parcel ID'], ['loop_url', 'dotloop link']].map(([k, l]) => `<div class="field"><label>${l}</label><input type="text" data-f="${k}" value="${esc(d[k])}"></div>`).join('')}
      </div>
      <div class="field" style="margin-top:12px"><label>Notes</label><textarea data-f="notes">${esc(d.notes)}</textarea></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" data-act="save">Save details</button><span class="spacer"></span><button class="btn btn-x" data-act="delete">Delete house</button></div>
    </section>

    <section class="card"><h2>Emails</h2>
      ${j.tracking ? '' : '<p class="note" style="margin:6px 0 8px">Delivery tracking is off: turn it on so you can see Delivered / Opened / Bounced here (Render setting RESEND_WEBHOOK_SECRET).</p>'}
      ${j.emails.length ? `<table class="plain" style="margin-top:8px"><tbody>${j.emails.map(m => `<tr><td><b>${esc({ offer: 'Offer', followup1: 'Follow-up 1', followup2: 'Follow-up 2', 'seller-sign': 'Signing link to seller', 'signed-copy': 'Signed copy', 'signed-notice': 'Signed notice (you)', 'agent-forwarded': 'Agent sent to seller (you)', 'bounce-notice': 'Bounce notice (you)' }[m.kind] || m.kind)}</b> → ${esc(m.to_email)}<br><span class="muted">${esc(m.at.slice(0, 16))}${m.status_note ? ' · ' + esc(m.status_note) : ''}${m.error ? ' · ' + esc(m.error) : ''}</span></td><td style="text-align:right"><span class="badge ${chipTone(m.status)}">${esc(chipText(m.status))}</span></td></tr>`).join('')}</tbody></table>` : '<p class="note" style="margin-top:8px">No emails yet.</p>'}
    </section>

    <div class="grid2">
      <section class="card"><h2>Documents</h2>
        ${docs.length ? `<ul class="hist" style="margin-top:8px">${docs.map(x => `<li>✅ <b>${esc(j.docLabels[x.kind] || x.kind)}</b> · <a href="/api/documents/${x.id}">${esc(x.filename)}</a> <button class="btn btn-x" style="min-height:28px;padding:0 8px" data-del="${x.id}">Remove</button></li>`).join('')}</ul>` : '<p class="note" style="margin-top:8px">No documents yet.</p>'}
        ${j.signatures.length ? `<p class="note" style="margin-top:8px"><a href="/api/deals/${d.id}/signing-record" target="_blank">Signing record</a> (who signed, when, and file fingerprints)</p>` : ''}
      </section>
      <section class="card"><h2>History</h2>
        <ul class="hist" style="margin-top:8px">${j.activity.map(a => `<li><span class="muted">${esc(a.at.slice(0, 16))}</span> · ${esc(a.text)}</li>`).join('')}</ul>
      </section>
    </div>`;

  const save = async body => { try { await api('/api/deals/' + d.id, { method: 'PATCH', body }); toast('Saved'); deal(id); } catch (err) { toast(err.message); } };
  view.querySelectorAll('select[data-f]').forEach(el => el.onchange = () => save({ [el.dataset.f]: el.value }));
  view.querySelectorAll('input[data-b]').forEach(el => el.onchange = () => save({ [el.dataset.b]: el.checked }));
  view.querySelector('[data-act=save]').onclick = () => {
    const body = {}; view.querySelectorAll('input[data-f], textarea[data-f]').forEach(el => body[el.dataset.f] = el.value); save(body);
  };
  view.querySelector('[data-act=delete]').onclick = async () => {
    if (!confirm(`Delete ${d.address} and its documents? This cannot be undone.`)) return;
    await api('/api/deals/' + d.id, { method: 'DELETE' }); location.hash = '#/deals/' + e.decision;
  };
  const pick = view.querySelector('[data-act=pick]');
  if (pick) pick.onclick = async () => {
    try { await api(`/api/deals/${d.id}/pick`, { method: 'POST', body: {} }); deal(id); }
    catch (err) { if (confirm(err.message + '\n\nPick it anyway?')) { await api(`/api/deals/${d.id}/pick`, { method: 'POST', body: { force: true } }); deal(id); } }
  };
  const toc = view.querySelector('[data-act=tocover]'); if (toc) toc.onclick = () => $('#coverCard').scrollIntoView({ behavior: 'smooth' });
  // cover letter editor
  (async () => {
    const c = await api(`/api/deals/${d.id}/cover-text`), w = c.current;
    const box = $('#coverForm'); if (!box) return;
    box.innerHTML = `
      <div class="field"><label>Opening paragraph</label><textarea id="cvOpen" rows="4">${esc(w.opening)}</textarea></div>
      <div class="field" style="margin-top:10px"><label>${c.fsbo ? '"Why sell to me"' : '"Why this offer is strong"'} points (one per line)</label><textarea id="cvBul" rows="5">${esc(w.bullets.join('\n'))}</textarea></div>
      <div class="field" style="margin-top:10px"><label>Additional information (optional, adds its own section)</label><textarea id="cvExtra" rows="3" placeholder="For example: I can close in 10 days, or I can leave the seller 2 weeks to move out after closing.">${esc(w.extra)}</textarea></div>
      <div class="field" style="margin-top:10px"><label>Closing paragraph</label><textarea id="cvClose" rows="3">${esc(w.closing)}</textarea></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" id="cvSave">Save cover letter</button><a class="btn btn-g" href="/api/deals/${d.id}/cover.pdf" target="_blank">Preview</a>${w.edited ? '<button class="btn btn-x" id="cvReset">Back to standard wording</button><span class="muted">Edited for this house</span>' : '<span class="muted">Standard wording</span>'}</div>`;
    $('#cvSave').onclick = async () => {
      try { await api(`/api/deals/${d.id}/cover-text`, { method: 'PUT', body: { opening: $('#cvOpen').value, bullets: $('#cvBul').value, extra: $('#cvExtra').value, closing: $('#cvClose').value } }); toast('Cover letter saved'); deal(id); }
      catch (err) { toast(err.message); }
    };
    const rs = $('#cvReset'); if (rs) rs.onclick = async () => { if (!confirm('Go back to the standard wording for this house?')) return; await api(`/api/deals/${d.id}/cover-text`, { method: 'PUT', body: { reset: true } }); toast('Back to standard'); deal(id); };
  })().catch(() => {});
  const again = view.querySelector('[data-act=again]');
  if (again) again.onclick = async () => {
    if (!confirm(`Send the offer again to ${d.agent_email || '(no email on file)'}?\n\nFix the email in Details first if it bounced.`)) return;
    again.disabled = true;
    try { const r = await api(`/api/deals/${d.id}/send`, { method: 'POST', body: { again: true } }); toast(r.mode === 'live' ? 'Offer sent again' : 'Test mode: recorded, not sent'); deal(id); }
    catch (err) { toast(err.message); again.disabled = false; }
  };
  const mk = view.querySelector('[data-act=links]');
  if (mk) mk.onclick = async () => {
    try {
      const r = await api(`/api/deals/${d.id}/sign-links`, { method: 'POST' });
      const main = r.links.find(l => l.party === 'seller' || l.party === 'listing agent') || r.links[0];
      const what = main.party === 'seller' ? 'Owner signing link' : 'Agent review link';
      try { await navigator.clipboard.writeText(main.url); toast(`${what} copied. Paste it in a text or email.`); } catch { prompt(`Copy this ${what.toLowerCase()}:`, main.url); }
      deal(id);
    } catch (err) { toast(err.message); }
  };
  view.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Link copied'); } catch { prompt('Copy this signing link:', b.dataset.copy); }
  });
  view.querySelectorAll('[data-void]').forEach(b => b.onclick = async () => {
    if (!confirm('Cancel this signing link? It will stop working.')) return;
    await api(`/api/sign-requests/${b.dataset.void}/void`, { method: 'POST' }); deal(id);
  });
  const radius = view.querySelector('[data-act=radius]');
  if (radius) radius.onclick = async () => {
    radius.disabled = true; radius.textContent = 'Checking the map…';
    try { const r = await api(`/api/deals/${d.id}/residency-check`, { method: 'POST' }); toast(`Radius check: ${r.result}`); deal(id); }
    catch (err) { toast(err.message); radius.disabled = false; radius.textContent = 'Run radius check'; }
  };
  const build = view.querySelector('[data-act=build]');
  if (build) build.onclick = async () => {
    if (done.sign && !confirm('Building again replaces the signed papers. You will need to sign again. Continue?')) return;
    build.disabled = true;
    try { const r = await api(`/api/deals/${d.id}/build`, { method: 'POST' }); toast('Built: ' + r.made.join(' and ')); location.hash = '#/sign/' + d.id; }
    catch (err) { toast(err.message); build.disabled = false; }
  };
  const pof = view.querySelector('[data-act=pof]');
  if (pof) pof.onclick = async () => { try { await api(`/api/deals/${d.id}/use-default-pof`, { method: 'POST' }); toast('Cogo letter attached'); deal(id); } catch (err) { toast(err.message); } };
  view.querySelectorAll('input[data-up]').forEach(el => el.onchange = async () => {
    if (!el.files[0]) return;
    const fd = new FormData(); fd.append('kind', el.dataset.up); fd.append('file', el.files[0]);
    try { await api(`/api/deals/${d.id}/documents`, { method: 'POST', body: fd }); toast('Uploaded'); deal(id); } catch (err) { toast(err.message); }
  });
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (!confirm('Remove this document?')) return; await api('/api/documents/' + b.dataset.del, { method: 'DELETE' }); deal(id); });
  const send = view.querySelector('[data-act=send]');
  if (send) send.onclick = async () => {
    if (!confirm(`Email the signed contract and proof of funds to ${d.agent_name || 'the agent'} (${d.agent_email || 'no email on file'})?`)) return;
    send.disabled = true;
    try { const r = await api(`/api/deals/${d.id}/send`, { method: 'POST' }); toast(r.mode === 'live' ? 'Offer sent' : 'Test mode: offer recorded, not emailed'); deal(id); }
    catch (err) { toast(err.message); send.disabled = false; }
  };
}

// ---------- add / import ----------
async function add() {
  view.innerHTML = `
    <h1>Add houses</h1>
    <div class="grid2">
      <section class="card"><h2>Import a list</h2>
        <p class="note" style="margin:6px 0 12px">Upload a CSV from your Offer Tracker (File → Download → CSV) or a realMLS export. Houses already here (same MLS #) are updated, new ones are added.</p>
        <input type="file" id="csv" accept=".csv"><div class="row" style="margin-top:12px"><button class="btn btn-d" id="imp">Import</button></div>
      </section>
      <section class="card"><h2>Add one house</h2>
        <form id="one" class="fields" style="margin-top:10px">
          ${[['address', 'Address', 'text'], ['zip', 'ZIP', 'text'], ['mls', 'MLS #', 'text'], ['list_price', 'Asking price', 'number'], ['arv', 'Worth after fixing', 'number'], ['sqft', 'Square feet', 'number']].map(([k, l, t]) => `<div class="field"><label>${l}</label><input name="${k}" type="${t}" ${k === 'address' ? 'required' : ''}></div>`).join('')}
          <div class="field"><label>Repair level</label><select name="repair_level"><option>Light</option><option selected>Medium</option><option>Heavy</option></select></div>
          <label class="row"><input type="checkbox" class="check" name="fsbo" value="1"> For sale by owner (no agent)</label>
          <div class="row"><button class="btn btn-d" type="submit">Add house</button></div>
        </form>
      </section>
    </div>`;
  $('#imp').onclick = async () => {
    const f = $('#csv').files[0]; if (!f) return toast('Choose a CSV file first');
    const fd = new FormData(); fd.append('file', f);
    try { const r = await api('/api/import', { method: 'POST', body: fd }); toast(`${r.added} added, ${r.updated} updated`); location.hash = '#/deals/CHECK'; } catch (e) { toast(e.message); }
  };
  $('#one').onsubmit = async ev => {
    ev.preventDefault();
    const body = Object.fromEntries(new FormData(ev.target));
    try { const r = await api('/api/deals', { method: 'POST', body }); location.hash = '#/deal/' + r.id; } catch (e) { toast(e.message); }
  };
}

// ---------- settings ----------
async function settings() {
  const [j, t, sg] = await Promise.all([api('/api/settings'), api('/api/templates'), api('/api/settings/signature')]);
  const s = j.settings;
  const f = (k, l, step = 'any', hint = '') => `<div class="field"><label>${l}</label><input type="number" step="${step}" data-s="${k}" value="${s[k]}">${hint ? `<span class="note">${hint}</span>` : ''}</div>`;
  const tx = (k, l, hint = '') => `<div class="field"><label>${l}</label><input type="text" data-s="${k}" value="${esc(s[k])}">${hint ? `<span class="note">${hint}</span>` : ''}</div>`;
  const tmpl = kind => t.templates.find(x => x.kind === kind);
  const tRow = (kind, name, hint) => {
    const x = tmpl(kind);
    return `<div class="tmpl"><div><b>${name}</b><br><span class="note">${x ? `${esc(x.filename)} · ${x.pages} page${x.pages > 1 ? 's' : ''} · ${x.fields.length ? `<span style="color:var(--go)">✓ ${x.fields.length} boxes set up</span>` : '<span style="color:var(--pass)">boxes not set up yet</span>'}` : hint}</span></div>
      <div class="row">${x ? `<a class="btn btn-d" href="#/template/${x.id}">Set up boxes</a>` : ''}<label class="btn btn-g">${x ? 'Replace PDF' : 'Upload blank PDF'}<input type="file" hidden accept=".pdf" data-tmpl="${kind}"></label></div></div>`;
  };
  view.innerHTML = `
    <h1>Settings</h1>
    <section class="card"><h2>Your signature</h2>
      <p class="note" style="margin:6px 0 12px">Sign once with your finger or mouse. The back office puts it on each contract when you press Sign.</p>
      <div class="grid2">
        <div><label class="lbl">Signature</label><canvas class="pad" id="padSig" width="600" height="180"></canvas><button class="btn btn-g" data-clear="padSig">Clear</button></div>
        <div><label class="lbl">Initials</label><canvas class="pad" id="padIni" width="300" height="180"></canvas><button class="btn btn-g" data-clear="padIni">Clear</button></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" id="saveSig">Save signature</button>${sg.signature ? '<span class="note" style="color:var(--go)">✓ Signature saved</span>' : ''}</div>
    </section>
    <section class="card"><h2>Offer papers</h2>
      <p class="note" style="margin:6px 0 12px">Upload each blank form once (from your Florida Realtors forms), then click "Set up boxes" and show where each item goes. Every house after that fills in by itself.</p>
      ${tRow('contract', 'AS IS contract', 'Upload the blank Florida AS IS contract PDF.')}
      ${tRow('cobroker', 'Co-broker agreement', 'Upload the blank co-broker (compensation) agreement PDF.')}
      <div class="fields" style="margin-top:14px">
        ${tx('deposit', 'Deposit', 'Number only, the form already prints the $')}${tx('escrow_agent', 'Escrow / title agent')}${f('closing_days', 'Close in (days)', '1')}${tx('county', 'County')}
        ${tx('license_no', 'Your license #')}${tx('cobroker_fee', 'Co-broker fee', 'For example 3% of the purchase price')}
      </div>
      <div class="field" style="margin-top:12px"><label>Additional terms <span class="note">({ARV} is replaced with each house's ARV contingency)</span></label><textarea data-s="additional_terms">${esc(s.additional_terms)}</textarea></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" data-save>Save</button></div>
    </section>
    <section class="card"><h2>Cover letter signature</h2>
      <p class="note" style="margin:6px 0 10px">A one-page cover letter goes first with every offer. Agent version: William Wallace, Dalton Wade Realty, website. For sale by owner version: William Wallace, phone, email, website.</p>
      <div class="fields">
        ${tx('letter_phone', 'Phone (owner letter)')}${tx('letter_email', 'Email (owner letter)')}
        ${tx('letter_fsbo_site', 'Website (owner letter)')}${tx('letter_agent_site', 'Website (agent letter)')}
      </div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" data-save>Save</button></div>
    </section>
    <section class="card"><h2>Rentals for SO housing</h2>
      <div class="fields" style="margin-top:10px">
        ${f('rental_max_rent', 'Highest rent ($/month)', '50')}${f('rental_min_beds', 'At least this many bedrooms', '1')}
        ${tx('rental_city', 'City')}${tx('rental_state', 'State')}
      </div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" data-save>Save</button></div>
    </section>
    <section class="card"><h2>Offer rules</h2>
      <div class="fields" style="margin-top:10px">
        ${f('offer_pct', 'Offer % of value after fixing', '0.01', '0.65 = 65%')}
        ${f('repair_light', 'Light repairs ($/sq ft)')}${f('repair_medium', 'Medium repairs ($/sq ft)')}${f('repair_heavy', 'Heavy repairs ($/sq ft)')}
        ${f('cogo_ltv', 'Cogo lends (% of value after fixing)', '0.01', '0.70 = 70%')}${f('closing_pct', 'Closing cost cushion', '0.01', '0.05 = 5%')}
        ${f('arv_cap', 'Skip houses worth more than ($)')}${f('cogo_max_houses', 'Houses Cogo funds at once', '1')}
        ${f('weekly_goal', 'Offers per week', '1')}${f('refi_ltv', 'Refinance loan (% of value)', '0.01', '0.75 = 75%')}
        ${f('followup1_days', 'First follow-up (business days)', '1')}${f('followup2_days', 'Second follow-up (business days)', '1')}
        <div class="field"><label>Main residents</label><select data-s="target_resident"><option value="offenders" ${s.target_resident === 'offenders' ? 'selected' : ''}>Registered offenders (1,000 ft rule)</option><option value="predators" ${s.target_resident === 'predators' ? 'selected' : ''}>Sexual predators (2,500 ft rule)</option></select></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" data-save>Save rules</button></div>
    </section>
    <section class="card"><h2>Cogo proof of funds</h2>
      <p class="note" style="margin:6px 0 12px">Upload your Cogo approval letter once. Each house can then attach it with one click. ${j.defaultPof ? `Saved: <b>${esc(j.defaultPof)}</b>` : 'Nothing saved yet.'}</p>
      <input type="file" id="pofFile" accept=".pdf"><div class="row" style="margin-top:12px"><button class="btn btn-d" id="savePof">Upload letter</button></div>
    </section>
    <section class="card"><h2>Email</h2>
      <p class="note" style="margin-top:6px">${j.mode === 'live' ? `Live: offers go out from ${esc(j.from)}.` : 'Test mode: emails are recorded on each house but not sent. Add RESEND_API_KEY on Render to go live.'}</p>
      <div class="row" style="margin-top:12px"><button class="btn btn-d" id="testE">Send me a test email</button><button class="btn btn-g" id="runF">Send due follow-ups now</button></div>
    </section>`;
  const pads = { padSig: pad($('#padSig'), sg.signature), padIni: pad($('#padIni'), sg.initials) };
  view.querySelectorAll('[data-clear]').forEach(b => b.onclick = () => pads[b.dataset.clear].clear());
  $('#saveSig').onclick = async () => {
    if (pads.padSig.empty()) return toast('Sign in the signature box first');
    try { await api('/api/settings/signature', { method: 'POST', body: { signature: pads.padSig.png(), initials: pads.padIni.empty() ? '' : pads.padIni.png() } }); toast('Signature saved'); settings(); } catch (e) { toast(e.message); }
  };
  view.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const body = {}; view.querySelectorAll('[data-s]').forEach(el => body[el.dataset.s] = el.value);
    await api('/api/settings', { method: 'POST', body }); toast('Saved');
  });
  view.querySelectorAll('[data-tmpl]').forEach(el => el.onchange = async () => {
    if (!el.files[0]) return;
    const fd = new FormData(); fd.append('kind', el.dataset.tmpl); fd.append('file', el.files[0]);
    try { const r = await api('/api/templates', { method: 'POST', body: fd }); toast(r.preset ? `Recognized the ${r.preset}: boxes are already placed. Check them, then Save.` : 'Uploaded. Now show where each item goes.'); location.hash = '#/template/' + r.id; } catch (e) { toast(e.message); }
  });
  $('#savePof').onclick = async () => {
    const file = $('#pofFile').files[0]; if (!file) return toast('Choose the letter first');
    const fd = new FormData(); fd.append('file', file); await api('/api/settings/pof', { method: 'POST', body: fd }); toast('Cogo letter saved'); settings();
  };
  $('#testE').onclick = async () => {
    try { const r = await api('/api/test-email', { method: 'POST' }); toast(r.mode === 'live' ? `Test email sent to ${r.to}` : 'Test mode: recorded, not sent (no Resend key yet)'); } catch (e) { toast(e.message); }
  };
  $('#runF').onclick = async () => { const r = await api('/api/run-followups', { method: 'POST' }); toast(`${r.sent} follow-up(s) sent`); };
}

// Signature pad: draw with finger or mouse, export a trimmed transparent PNG
function pad(canvas, existing) {
  const ctx = canvas.getContext('2d'); let drawing = false, dirty = false;
  ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0d1a59';
  if (existing) { const im = new Image(); im.onload = () => { const sc = Math.min(canvas.width / im.width, canvas.height / im.height, 1); ctx.drawImage(im, (canvas.width - im.width * sc) / 2, (canvas.height - im.height * sc) / 2, im.width * sc, im.height * sc); dirty = true; }; im.src = existing; }
  const pt = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  canvas.onpointerdown = e => { drawing = true; canvas.setPointerCapture(e.pointerId); const [x, y] = pt(e); ctx.beginPath(); ctx.moveTo(x, y); };
  canvas.onpointermove = e => { if (!drawing) return; const [x, y] = pt(e); ctx.lineTo(x, y); ctx.stroke(); dirty = true; };
  canvas.onpointerup = canvas.onpointercancel = () => { drawing = false; };
  return {
    clear() { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; },
    empty: () => !dirty,
    png() {
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let x0 = width, y0 = height, x1 = 0, y1 = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < x0) return canvas.toDataURL('image/png');
      const pad = 6, c = document.createElement('canvas'); c.width = x1 - x0 + pad * 2; c.height = y1 - y0 + pad * 2;
      c.getContext('2d').drawImage(canvas, x0 - pad, y0 - pad, c.width, c.height, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    }
  };
}

// ---------- PDF viewing (pdf.js, served from this site) ----------
let pdfjsLib;
async function loadPdf(url) {
  if (!pdfjsLib) { pdfjsLib = await import('/vendor/pdfjs/pdf.min.mjs'); pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'; }
  const data = await (await fetch(url)).arrayBuffer();
  return pdfjsLib.getDocument({ data, isEvalSupported: false, standardFontDataUrl: '/vendor/pdfjs-fonts/' }).promise;
}
async function renderPages(pdf, holder, width) {
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (width / base.width) * (window.devicePixelRatio || 1) });
    const wrapEl = document.createElement('div'); wrapEl.className = 'pdfpage'; wrapEl.dataset.page = i - 1;
    wrapEl.style.aspectRatio = `${base.width} / ${base.height}`;
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    wrapEl.appendChild(c); holder.appendChild(wrapEl);
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    out.push(wrapEl);
  }
  return out;
}

// ---------- template box editor ----------
const SIZE = { signature: [0.24, 0.035], initials: [0.07, 0.022], sign_date: [0.12, 0.016], additional_terms: [0.8, 0.08], text: [0.26, 0.016] };
async function template(id) {
  const t = (await api('/api/templates')).templates.find(x => String(x.id) === String(id));
  if (!t) throw new Error('That form was not found.');
  const { sources } = await api('/api/templates');
  let fields = t.fields.map(f => ({ ...f })), selected = null;
  const kindName = t.kind === 'contract' ? 'AS IS contract' : 'co-broker agreement';
  view.innerHTML = `
    <p><a href="#/settings">← Back to Settings</a></p>
    <h1>Set up the ${kindName}</h1>
    <p class="note">1) Pick what goes in a box. 2) Tap the page where it goes. Drag a box to move it, drag its corner to resize, × to remove. Put "Your signature" and "Your initials" everywhere the buyer signs or initials.</p>
    <div class="edbar card">
      <div class="field"><label>What goes in the box</label><select id="src">${Object.entries(sources).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
      <div class="field" id="customWrap" hidden><label>Text</label><input id="customText" type="text"></div>
      <div class="field" style="max-width:110px"><label>Text size</label><input id="fsize" type="number" min="6" max="14" value="10"></div>
      <span class="spacer"></span><span class="muted" id="count"></span>
      <button class="btn btn-p" id="saveF">Save boxes</button>
    </div>
    <div id="pages" class="pages"><p class="note">Loading the form…</p></div>`;
  const src = $('#src'), holder = $('#pages');
  src.onchange = () => { $('#customWrap').hidden = src.value !== 'custom'; };
  const pdf = await loadPdf(`/api/templates/${t.id}/file`);
  holder.innerHTML = '';
  const pages = await renderPages(pdf, holder, Math.min(900, holder.clientWidth || 900));
  const draw = () => {
    holder.querySelectorAll('.box').forEach(b => b.remove());
    fields.forEach((f, i) => {
      const b = document.createElement('div');
      b.className = 'box ' + (['signature', 'initials'].includes(f.source) ? 'sig' : '') + (selected === i ? ' sel' : '');
      Object.assign(b.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' });
      b.innerHTML = `<span>${esc(f.source === 'custom' ? f.text : sources[f.source])}</span><i class="x" title="Remove">×</i><i class="rs"></i>`;
      b.querySelector('.x').onpointerdown = e => { e.stopPropagation(); fields.splice(i, 1); selected = null; draw(); };
      b.onpointerdown = e => drag(e, i, e.target.classList.contains('rs') ? 'resize' : 'move');
      pages[f.page].appendChild(b);
    });
    $('#count').textContent = `${fields.length} boxes · ${fields.filter(f => f.source === 'signature').length} signature · ${fields.filter(f => f.source === 'initials').length} initials`;
  };
  function drag(e, i, mode) {
    e.preventDefault(); e.stopPropagation(); selected = i;
    const f = fields[i], r = pages[f.page].getBoundingClientRect(), sx = e.clientX, sy = e.clientY, o = { ...f };
    const move = ev => {
      const dx = (ev.clientX - sx) / r.width, dy = (ev.clientY - sy) / r.height;
      if (mode === 'move') { f.x = Math.min(1 - f.w, Math.max(0, o.x + dx)); f.y = Math.min(1 - f.h, Math.max(0, o.y + dy)); }
      else { f.w = Math.max(0.02, Math.min(1 - f.x, o.w + dx)); f.h = Math.max(0.008, Math.min(1 - f.y, o.h + dy)); }
      draw();
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); draw(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  pages.forEach(pg => pg.onpointerdown = e => {
    if (e.target !== pg.querySelector('canvas')) return;
    const r = pg.getBoundingClientRect(), k = src.value;
    if (k === 'custom' && !$('#customText').value.trim()) return toast('Type the fixed text first');
    const [w, h] = SIZE[k] || SIZE.text;
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    fields.push({ page: +pg.dataset.page, x: Math.min(1 - w, x), y: Math.max(0, Math.min(1 - h, y - h / 2)), w, h, source: k, text: k === 'custom' ? $('#customText').value.trim() : '', size: +$('#fsize').value || 10 });
    selected = fields.length - 1; draw();
  });
  $('#saveF').onclick = async () => {
    if (!fields.some(f => f.source === 'signature')) return toast('Add at least one "Your signature" box');
    try { const r = await api(`/api/templates/${t.id}/fields`, { method: 'PUT', body: { fields } }); toast(`Saved ${r.count} boxes`); } catch (e) { toast(e.message); }
  };
  draw();
}

// ---------- review & sign ----------
async function signView(id) {
  const j = await api('/api/deals/' + id);
  const d = j.deal, docs = j.documents;
  const unsigned = docs.filter(x => ['contract', 'cobroker'].includes(x.kind));
  const signed = docs.filter(x => ['signed_contract', 'signed_cobroker'].includes(x.kind));
  const showing = d.contract_signed && signed.length ? signed : unsigned;
  view.innerHTML = `
    <p><a href="#/deal/${d.id}">← Back to ${esc(d.address)}</a></p>
    <h1>${d.contract_signed ? 'Signed papers' : 'Review & sign'}</h1>
    <p class="note">${esc(d.address)} · price ${money(d.eval.price)} · buyer Noni Holdings, LLC</p>
    ${!showing.length ? `<div class="card"><p class="note">Nothing to sign yet. Go back and press "Build the papers".</p></div>` : ''}
    <div id="docs"></div>
    ${!d.contract_signed && unsigned.length ? `
    <section class="card signbox">
      <h2>Sign ${unsigned.length > 1 ? 'both papers' : 'the contract'}</h2>
      ${j.hasSignature ? '' : '<p class="error">Save your signature under Settings first.</p>'}
      <label class="row" style="margin:10px 0"><input type="checkbox" class="check" id="consent"> I agree to sign these documents electronically, and my electronic signature is as binding as my handwritten signature.</label>
      <div class="row"><button class="btn btn-p" id="signBtn" ${j.hasSignature ? '' : 'disabled'}>Sign as William Wallace for Noni Holdings, LLC</button><a class="btn btn-g" href="#/deal/${d.id}">Not yet</a></div>
    </section>` : ''}`;
  const holder = $('#docs');
  for (const doc of showing) {
    const sec = document.createElement('section'); sec.className = 'card';
    sec.innerHTML = `<div class="row"><h2>${esc(j.docLabels[doc.kind])}</h2><span class="spacer"></span><a class="btn btn-g" href="/api/documents/${doc.id}">Download</a></div><div class="pages"></div>`;
    holder.appendChild(sec);
    try { await renderPages(await loadPdf('/api/documents/' + doc.id), sec.querySelector('.pages'), Math.min(860, sec.clientWidth - 40)); }
    catch { sec.querySelector('.pages').innerHTML = '<p class="error">Could not show this PDF. Use Download.</p>'; }
  }
  const btn = $('#signBtn');
  if (btn) btn.onclick = async () => {
    if (!$('#consent').checked) return toast('Check the box to agree to sign electronically');
    btn.disabled = true;
    try { await api(`/api/deals/${d.id}/sign`, { method: 'POST', body: { consent: true } }); toast('Signed'); location.hash = '#/deal/' + d.id; }
    catch (e) { toast(e.message); btn.disabled = false; }
  };
}

// ---------- rentals ----------
async function rentalsView(show = 'good') {
  const j = await api('/api/rentals?show=' + show);
  const cnt = k => (j.counts.find(c => c.residency === k) || {}).n || 0;
  const zillow = x => 'https://www.zillow.com/homes/' + encodeURIComponent(`${x.address}, ${x.city || 'Jacksonville'}, FL ${x.zip || ''}`).replace(/%20/g, '-') + '_rb/';
  view.innerHTML = `
    <div class="row"><h1>Rentals for SO housing</h1><span class="spacer"></span><button class="btn btn-p" id="findR" ${j.hasKey ? '' : 'disabled'}>Find rentals now</button></div>
    <p class="note">Houses for rent in ${esc(j.settings.city)} at <b>$${Number(j.settings.max).toLocaleString('en-US')}/month or less</b> with <b>${j.settings.beds}+ bedrooms</b>. Each one gets the radius check automatically. Change these in Settings.
      ${j.checking ? '<b>Checking distances now…</b> refresh in a minute.' : ''}</p>
    ${j.hasKey ? '' : '<div class="card"><p class="error">Add your RentCast key on Render (RENTCAST_API_KEY) to turn this on. The free plan includes 50 searches a month.</p></div>'}
    <div class="piles" style="margin:14px 0">
      <a class="pile GO" href="#/rentals/good"><span class="n">${cnt('Clear')}</span><span class="t">Clear</span><span class="s">Nothing within 2,500 ft</span></a>
      <a class="pile CHECK" href="#/rentals/good"><span class="n">${cnt('1,000 ft OK only')}</span><span class="t">1,000 ft OK only</span><span class="s">Registered offenders only</span></a>
      <a class="pile PASS" href="#/rentals/all"><span class="n">${cnt('Too close')}</span><span class="t">Too close</span><span class="s">Inside 1,000 ft</span></a>
    </div>
    <div class="tabs">${[['good', 'Can live there'], ['saved', 'Saved'], ['all', 'All'], ['hidden', 'Hidden']].map(([k, l]) => `<a class="tab ${k === show ? 'on' : ''}" href="#/rentals/${k}">${l}</a>`).join('')}</div>
    ${j.rentals.length ? `<div class="card"><table class="plain"><thead><tr><th>House</th><th>Rent</th><th>Beds/Baths</th><th>Residency</th><th>Contact</th><th></th></tr></thead><tbody>
      ${j.rentals.map(x => `<tr>
        <td><b>${esc(x.address)}</b><br><span class="muted">${esc(x.zip)} · ${x.sqft ? x.sqft.toLocaleString('en-US') + ' sq ft · ' : ''}${x.days_on_market != null ? x.days_on_market + ' days listed' : ''}</span><br>
          <a href="${zillow(x)}" target="_blank" rel="noopener">Zillow</a> · <a href="${gmaps(`${x.address}, ${x.city || 'Jacksonville'}, FL ${x.zip || ''}`, 'schools')}" target="_blank" rel="noopener">Map</a></td>
        <td>$${(x.rent || 0).toLocaleString('en-US')}</td>
        <td>${x.beds ?? '?'} / ${x.baths ?? '?'}</td>
        <td><span class="badge ${resTone(x.residency)}">${esc(x.residency)}</span><br><span class="muted" style="font-size:12px">${esc((x.residency_note || '').split(' Within')[0])}</span></td>
        <td>${esc(x.contact_name)}${x.office ? '<br><span class="muted">' + esc(x.office) + '</span>' : ''}${x.contact_phone ? '<br>' + esc(x.contact_phone) : ''}${x.contact_email ? '<br>' + esc(x.contact_email) : ''}</td>
        <td><select data-rs="${x.id}">${['New', 'Saved', 'Contacted', 'Hidden'].map(v => `<option ${v === x.status ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
      </tr>`).join('')}</tbody></table></div>` : `<div class="card"><p class="note">${show === 'good' ? 'No rentals that pass the radius check yet. Press "Find rentals now".' : 'Nothing here.'}</p></div>`}
    <p class="note" style="margin-top:10px">Before you sign a lease: tell the landlord how the house will be used and get written permission to sublease or rent by the room, and verify the address with JSO/probation.</p>`;
  const f = $('#findR');
  if (f) f.onclick = async () => {
    f.disabled = true; f.textContent = 'Searching…';
    try { const r = await api('/api/rentals/search', { method: 'POST' }); toast(`${r.matching} rentals match, ${r.added} new. Checking distances…`); setTimeout(() => rentalsView(show), 1500); }
    catch (e) { toast(e.message); f.disabled = false; f.textContent = 'Find rentals now'; }
  };
  view.querySelectorAll('[data-rs]').forEach(el => el.onchange = async () => { await api('/api/rentals/' + el.dataset.rs, { method: 'PATCH', body: { status: el.value } }); toast('Saved'); rentalsView(show); });
  if (j.checking) setTimeout(() => { if (location.hash.startsWith('#/rentals')) rentalsView(show); }, 15000);
}

// ---------- guide ----------
function guide() {
  view.innerHTML = `
    <h1>How it works</h1>
    <section class="card"><h2>The 7 steps, in order</h2>
      <ol class="steps" style="margin-top:12px">
        <li><span class="t">Find houses: realMLS search (3+ bedrooms, 90+ days for sale, needs repairs, worth $200k or less after fixing). Import the list on "Add houses".</span></li>
        <li><span class="t">Residency check: is it at least 1,000 ft from every school, park, playground and daycare? Then you verify with JSO or probation.</span></li>
        <li><span class="t">Similar homes that sold: at least 3 fixed-up homes nearby set "Worth after fixing".</span></li>
        <li><span class="t">Offer math: most we'll pay = 65% of worth after fixing minus repairs. The Cogo loan must cover everything (100% financed).</span></li>
        <li><span class="t">realtor.com check: still for sale, same price, same agent, the same day you send.</span></li>
        <li><span class="t">Send the offer: pick 5 for the week, press Build the papers (contract + co-broker agreement fill in by themselves), attach the Cogo proof of funds, review and sign right here, press Send. When the seller signs, upload it and put it in dotloop for the broker.</span></li>
        <li><span class="t">Follow up: the back office emails the agent on day 3 and day 10, and stops when you mark Countered, Under contract or Dead.</span></li>
      </ol>
    </section>
    <section class="card"><h2>What the colors mean</h2>
      <p><span class="badge GO">● GO</span> Every check passed. Pick it for this week.</p>
      <p><span class="badge CHECK">● CHECK</span> A step is not done yet. The card says which one.</p>
      <p><span class="badge PASS">● SKIP</span> It breaks a rule (too close to a school, worth too much, not fully financed, no longer for sale).</p>
    </section>
    <section class="card"><h2>Words we use</h2>
      <table class="plain"><tbody>
        <tr><th>Worth after fixing</th><td>What the house should sell for once it is repaired, based on similar fixed-up homes nearby (investors call this ARV).</td></tr>
        <tr><th>Most we'll pay</th><td>65% of worth after fixing, minus repairs. Never more than the asking price.</td></tr>
        <tr><th>Similar homes that sold</th><td>Comps: nearby homes of about the same size that sold in the last 6 months.</td></tr>
        <tr><th>Money left over</th><td>What is left from the Cogo loan after price, repairs and closing. Below zero means we bring our own cash.</td></tr>
        <tr><th>Proof of funds</th><td>The Cogo Capital letter that shows the agent we can pay.</td></tr>
        <tr><th>Bank-owned (REO)</th><td>The bank took the house back and is selling it.</td></tr>
        <tr><th>Inspection period</th><td>The days after the seller accepts when we inspect, get contractor bids, and can renegotiate or cancel.</td></tr>
        <tr><th>Registered offender vs. predator</th><td>Offenders: 1,000 ft rule (Florida). Predators: 2,500 ft rule (Jacksonville).</td></tr>
      </tbody></table>
    </section>`;
}

api('/api/summary').then(s => { $('#mode').textContent = s.mode === 'live' ? 'Email: live' : 'Email: test mode'; $('#mode').className = 'mode ' + s.mode; }).catch(() => {});
route();
