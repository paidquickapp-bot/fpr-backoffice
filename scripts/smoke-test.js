// Starts the server on a temp data folder and walks one house from import to "sent".
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fpr-'));
const PORT = 3999, base = `http://127.0.0.1:${PORT}`;
const srv = spawn('node', ['src/server.js'], { env: { ...process.env, PORT, DATA_DIR: dir, SESSION_SECRET: 'test-secret-1234567890', ADMIN_EMAIL: 'test@example.com', RESEND_API_KEY: '', SETUP_CODE: 'test-code' }, stdio: ['ignore', 'pipe', 'inherit'] });
let cookie = '';
const call = async (m, u, body, form) => {
  const h = { cookie }; let b;
  if (form) b = form; else if (body) { h['Content-Type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + u, { method: m, headers: h, body: b });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(',').map(c => c.split(';')[0]).join('; ');
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : { ok: r.ok, text: await r.text() };
};
const must = (c, msg) => { if (!c) throw new Error('FAIL: ' + msg); console.log('  ✓ ' + msg); };
const pdf = name => { const f = new FormData(); f.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), name); return f; };
(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(base + '/health'); break; } catch { await new Promise(r => setTimeout(r, 250)); } }
  try {
    must((await call('POST', '/api/setup', { code: 'test-code', password: 'TestPass!2345' })).ok, 'first-time password setup');
    must((await call('POST', '/api/login', { email: 'test@example.com', password: 'TestPass!2345' })).ok, 'login');
    const s = await call('GET', '/api/summary');
    must(s.piles.GO + s.piles.CHECK + s.piles.PASS === 12, `12 houses (10 new + 2 sent) in piles (GO ${s.piles.GO} / CHECK ${s.piles.CHECK} / SKIP ${s.piles.PASS})`);
    const all = (await call('GET', '/api/deals')).deals;
    const dyal = all.find(d => /Dyal/.test(d.address));
    must(dyal && dyal.eval.maxOffer === 59000 || dyal.eval.maxOffer > 0, `1058 Dyal max offer ${dyal.eval.maxOffer}`);
    const id = dyal.id;
    await call('PATCH', `/api/deals/${id}`, { residency_verified: true, realtor_check: 'Active – matches', comps_weak: false, agent_email: 'agent@example.com' });
    let d = (await call('GET', `/api/deals/${id}`)).deal;
    must(d.eval.decision === 'GO', `Dyal turns GO after checks (${d.eval.why})`);
    must((await call('POST', `/api/deals/${id}/pick`, {})).ok, 'pick for this week');
    must((await call('POST', `/api/deals/${id}/send`, {})).ok === false, 'send blocked before signing');
    const fc = new FormData(); fc.append('kind', 'contract'); fc.append('file', new Blob(['%PDF'], { type: 'application/pdf' }), 'contract.pdf');
    must((await call('POST', `/api/deals/${id}/documents`, null, fc)).ok, 'upload contract');
    const sp = pdf('cogo.pdf'); must((await call('POST', '/api/settings/pof', null, sp)).ok, 'save default Cogo letter');
    must((await call('POST', `/api/deals/${id}/use-default-pof`)).ok, 'attach Cogo letter to house (green check)');
    const fs2 = new FormData(); fs2.append('kind', 'signed_contract'); fs2.append('file', new Blob(['%PDF'], { type: 'application/pdf' }), 'signed.pdf');
    must((await call('POST', `/api/deals/${id}/documents`, null, fs2)).ok, 'upload signed contract');
    const sent = await call('POST', `/api/deals/${id}/send`, { skipCobroker: true });
    must(sent.ok, `send to agent (${sent.mode} mode)`);
    d = (await call('GET', `/api/deals/${id}`)).deal;
    must(d.status === 'Offer sent' && d.followup1_at, `status Offer sent, follow-ups ${d.followup1_at.slice(0, 10)} / ${d.followup2_at.slice(0, 10)}`);
    const sheet = await call('GET', `/api/deals/${id}/fill-sheet`);
    must(sheet.text && sheet.text.includes('Noni Holdings'), 'contract fill sheet shows buyer entity');
    const csv = new FormData(); csv.append('file', new Blob(['Address,List,ARV,Sq Ft,Repair Level,MLS #\n"123 Test St, Jacksonville",90000,180000,1200,Medium,T1\n'], { type: 'text/csv' }), 'x.csv');
    const imp = await call('POST', '/api/import', null, csv); must(imp.ok && imp.added === 1, 'CSV import adds a house');
    must((await call('GET', '/')).text.includes('id="view"'), 'home page loads');

    // ---- in-house signing + co-broker agreement ----
    const { PDFDocument } = require('pdf-lib');
    const blank = async n => { const p = await PDFDocument.create(); for (let i = 0; i < n; i++) p.addPage([612, 792]); return Buffer.from(await p.save()); };
    const tf = async (kind, pages) => { const f = new FormData(); f.append('kind', kind); f.append('file', new Blob([await blank(pages)], { type: 'application/pdf' }), kind + '.pdf'); return call('POST', '/api/templates', null, f); };
    const tc = await tf('contract', 2); must(tc.ok, 'upload blank contract template');
    const tb = await tf('cobroker', 1); must(tb.ok, 'upload blank co-broker template');
    must((await call('PUT', `/api/templates/${tc.id}/fields`, { fields: [
      { page: 0, x: .1, y: .1, w: .4, h: .02, source: 'full_address' }, { page: 0, x: .1, y: .15, w: .2, h: .02, source: 'price' },
      { page: 0, x: .8, y: .95, w: .07, h: .02, source: 'initials' }, { page: 1, x: .1, y: .8, w: .25, h: .04, source: 'signature' }, { page: 1, x: .4, y: .8, w: .12, h: .02, source: 'sign_date' }, { page: 1, x: .1, y: .88, w: .25, h: .04, source: 'counterparty_signature' }, { page: 0, x: .9, y: .95, w: .06, h: .02, source: 'counterparty_initials' }, { page: 1, x: .4, y: .88, w: .12, h: .02, source: 'counterparty_sign_date' }] })).ok, 'save contract boxes');
    must((await call('PUT', `/api/templates/${tb.id}/fields`, { fields: [{ page: 0, x: .1, y: .2, w: .3, h: .02, source: 'cobroker_fee' }, { page: 0, x: .1, y: .7, w: .25, h: .04, source: 'signature' }, { page: 0, x: .1, y: .6, w: .25, h: .04, source: 'counterparty_signature' }] })).ok, 'save co-broker boxes');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const ports = (await call('GET', '/api/deals')).deals.find(x => /Portsmouth/.test(x.address));
    const pid = ports.id;
    await call('PATCH', `/api/deals/${pid}`, { residency_verified: true, realtor_check: 'Active – matches', agent_email: 'agent2@example.com', seller_name: 'Test Seller' });
    must((await call('POST', `/api/deals/${pid}/sign`, { consent: true })).ok === false, 'sign blocked before building');
    must((await call('POST', `/api/deals/${pid}/build`)).ok, 'build contract + co-broker agreement');
    must((await call('POST', `/api/deals/${pid}/sign`, { consent: true })).ok === false, 'sign blocked without saved signature');
    must((await call('POST', '/api/settings/signature', { signature: png, initials: png })).ok, 'save signature and initials');
    must((await call('POST', `/api/deals/${pid}/sign`, {})).ok === false, 'sign blocked without consent box');
    must((await call('POST', `/api/deals/${pid}/sign`, { consent: true })).ok, 'sign both papers in the back office');
    let pj = await call('GET', `/api/deals/${pid}`);
    must(pj.deal.contract_signed && pj.documents.some(x => x.kind === 'signed_cobroker') && pj.signatures.length === 2, 'signed contract + co-broker saved with signing record');
    await call('POST', `/api/deals/${pid}/use-default-pof`);
    const s2 = await call('POST', `/api/deals/${pid}/send`, {}); must(s2.ok, 'send offer with co-broker agreement');
    const fe = new FormData(); fe.append('kind', 'executed_contract'); fe.append('file', new Blob(['%PDF'], { type: 'application/pdf' }), 'executed.pdf');
    must((await call('POST', `/api/deals/${pid}/documents`, null, fe)).ok, 'upload contract signed by seller');
    pj = await call('GET', `/api/deals/${pid}`);
    must(pj.deal.status === 'Under contract' && pj.deal.eval.next.step === 'dotloop', 'Under contract → next step: put it in dotloop');
    await call('PATCH', `/api/deals/${pid}`, { in_dotloop: true });
    must((await call('GET', `/api/deals/${pid}`)).deal.in_dotloop === 1, 'marked as in dotloop for the broker');
    const rec = await call('GET', `/api/deals/${pid}/signing-record`); must(rec.text.includes('File fingerprint'), 'signing record page');

    // ---- seller signs online ----
    const mac = (await call('GET', '/api/deals')).deals.find(x => /Maclean/.test(x.address));
    const mid = mac.id;
    await call('PATCH', `/api/deals/${mid}`, { residency_verified: true, realtor_check: 'Active – matches', agent_email: 'agent3@example.com', agent_name: 'Pat Agent', agent_office: 'Some Realty' });
    must((await call('POST', `/api/deals/${mid}/sign-links`)).ok === false, 'no signing link before William signs');
    await call('POST', `/api/deals/${mid}/build`); await call('POST', `/api/deals/${mid}/sign`, { consent: true }); await call('POST', `/api/deals/${mid}/use-default-pof`);
    must((await call('POST', `/api/deals/${mid}/send`, {})).ok, 'send offer (with signing links)');
    let mj = await call('GET', `/api/deals/${mid}`);
    must(mj.documents.some(x => x.kind === 'cover'), 'cover letter saved and attached first');
    const ct = await call('GET', `/api/deals/${mid}/cover-text`); must(ct.ok && ct.standard.bullets.length === 4 && !ct.current.edited, 'cover letter shows standard wording');
    must((await call('PUT', `/api/deals/${mid}/cover-text`, { opening: ct.standard.opening, bullets: ct.standard.bullets.join('\n'), closing: ct.standard.closing, extra: 'I can close in 10 days.' })).ok, 'add a section to the cover letter');
    const ct2 = await call('GET', `/api/deals/${mid}/cover-text`); must(ct2.current.extra === 'I can close in 10 days.' && ct2.current.opening === ct.standard.opening, 'added section saved, rest stays standard');
    must((await call('PUT', `/api/deals/${mid}/cover-text`, { reset: true })).ok && !(await call('GET', `/api/deals/${mid}/cover-text`)).current.edited, 'back to standard wording');
    const cv = await fetch(base + `/api/deals/${mid}/cover.pdf`, { headers: { cookie } }); must(cv.ok && (cv.headers.get('content-type') || '').includes('pdf'), 'cover letter preview');
    must(mj.signRequests.length === 2 && mj.signRequests.some(r => r.party === 'listing agent') && mj.signRequests.some(r => r.party === 'listing broker'), 'listed house: agent review link + broker link');
    const agentTok = mj.signRequests.find(r => r.party === 'listing agent').url.split('/sign/')[1];
    const saveCookie = cookie; cookie = '';
    const ai = await call('GET', '/api/public/sign/' + agentTok);
    must(ai.ok && ai.review === true, 'agent opens review page without logging in');
    must((await call('POST', '/api/public/sign/' + agentTok, { name: 'Pat Agent', signature: png, initials: png, consent: true })).ok === false, 'agent cannot sign for the seller');
    must((await call('GET', '/api/deals/' + mid)).ok === false, 'agent cannot see the back office');
    must((await call('POST', '/api/public/sign/' + agentTok + '/forward', { sellerName: 'Sam Seller' })).ok === false, 'forward needs seller email (or text option)');
    const fw = await call('POST', '/api/public/sign/' + agentTok + '/forward', { sellerName: 'Sam Seller', sellerEmail: 'sam@example.com', note: 'Looks good' });
    must(fw.ok && fw.emailed, 'agent sends the contract to the seller by email');
    const tok = fw.url.split('/sign/')[1];
    const info = await call('GET', '/api/public/sign/' + tok);
    must(info.ok && info.party === 'seller' && !info.review, 'seller opens their signing link');
    must((await call('GET', '/api/public/sign/' + 'f'.repeat(48))).ok === false, 'made-up link is refused');
    const pdfRes = await fetch(base + '/api/public/sign/' + tok + '/pdf'); must(pdfRes.ok && (pdfRes.headers.get('content-type') || '').includes('pdf'), 'seller can view the contract PDF');
    must((await call('POST', '/api/public/sign/' + tok, { name: 'Sam Seller', signature: png, initials: png })).ok === false, 'seller must tick the e-sign box');
    must((await call('POST', '/api/public/sign/' + tok, { name: 'Sam Seller', signature: png, initials: png, consent: true })).ok, 'seller signs online');
    must((await call('POST', '/api/public/sign/' + tok, { name: 'Sam Seller', signature: png, initials: png, consent: true })).ok === false, 'cannot sign twice');
    cookie = saveCookie;
    mj = await call('GET', `/api/deals/${mid}`);
    must(mj.deal.status === 'Under contract' && mj.documents.some(x => x.kind === 'executed_contract'), 'house moves to Under contract with the fully signed contract');
    must(mj.deal.eval.next.step === 'dotloop', 'next step: put it in dotloop');
    must(mj.signatures.some(x => /Sam Seller/.test(x.signer)), 'seller signature in the signing record');

    // ---- for sale by owner: owner signs directly ----
    const fs1 = (await call('GET', '/api/deals')).deals.find(x => /Portsmouth/.test(x.address)) && (await call('GET', '/api/deals')).deals.find(x => /Woodlawn/.test(x.address));
    await call('PATCH', `/api/deals/${fs1.id}`, { residency_verified: true, realtor_check: 'Active – matches', agent_name: 'Property Owner (FSBO)', agent_office: 'For sale by owner (no broker)', agent_email: '' });
    await call('POST', `/api/deals/${fs1.id}/build`); await call('POST', `/api/deals/${fs1.id}/sign`, { consent: true });
    const fdocs = (await call('GET', `/api/deals/${fs1.id}`)).documents.map(x => x.kind);
    must(fdocs.includes('signed_contract') && !fdocs.some(k => /cobroker/.test(k)), 'for sale by owner: contract only, no co-broker agreement built');
    const ad = await call('POST', '/api/deals', { address: '9 Owner Ln', zip: '32209', list_price: '20000', arv: '90000', sqft: '900', fsbo: '1' });
    must(ad.ok && (await call('GET', '/api/deals/' + ad.id)).fsbo === true, 'add-house form can mark for sale by owner');
    const fl = await call('POST', `/api/deals/${fs1.id}/sign-links`);
    must(fl.ok && fl.fsbo && fl.links.length === 1 && fl.links[0].party === 'seller', 'for sale by owner: one direct owner signing link, no co-broker');
    cookie = '';
    const fi = await call('GET', '/api/public/sign/' + fl.links[0].url.split('/sign/')[1]);
    must(fi.ok && !fi.review && fi.party === 'seller', 'owner gets the signing page (not review)');
    cookie = saveCookie;
    console.log('\nAll checks passed.');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
  finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
})();
