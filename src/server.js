const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { parse } = require('csv-parse/sync');

const config = require('./config');
const { db, log } = require('./db');
const calc = require('./calc');
const email = require('./email');
const jobs = require('./jobs');
const sign = require('./sign');
const presets = require('./presets');
const residency = require('./residency');
const rentals = require('./rentals');
const cover = require('./cover');
const { seed } = require('./seed');

const seeded = seed();
if (seeded) console.log(`Loaded ${seeded} starter deals.`);

// ---------- admin password ----------
const getSetting = k => db.prepare('SELECT value FROM app_settings WHERE key=?').get(k)?.value || null;
const setSetting = (k, v) => db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(k, v);
let adminHash = config.admin.password ? bcrypt.hashSync(config.admin.password, 10) : getSetting('admin_hash');
const SETUP_CODE = process.env.SETUP_CODE || '';
if (!adminHash) {
  if (config.production && !SETUP_CODE) { console.error('Set ADMIN_PASSWORD or SETUP_CODE in production.'); process.exit(1); }
  if (!config.production && !SETUP_CODE) {
    const tmp = crypto.randomBytes(6).toString('hex');
    adminHash = bcrypt.hashSync(tmp, 10);
    console.log(`\nNo ADMIN_PASSWORD set. Temporary login for this run:\n  email: ${config.admin.email}\n  password: ${tmp}\n`);
  }
}
if (config.production && config.sessionSecret === 'change-me-in-production') { console.error('SESSION_SECRET must be set in production.'); process.exit(1); }

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'DENY');
  res.set('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; frame-ancestors 'none'; form-action 'self'");
  next();
});
app.use(cookieSession({ name: 'fpr_sess', keys: [config.sessionSecret], maxAge: 12 * 60 * 60 * 1000, sameSite: 'lax', httpOnly: true, secure: config.production }));

// ---------- public website (freepropertyreview.com) + lead capture + Chad (AI answering) ----------
const site = require('./site/router');
const leads = require('./leads');
// Health check first: Render calls it with the custom-domain host, which the site router would otherwise answer with a 404.
app.get('/health', (req, res) => res.json({ ok: true }));
app.use(site.router());
leads.publicRoutes(app);

const ok = (res, data = {}) => res.json({ ok: true, ...data });
const bad = (res, msg, code = 400) => res.status(code).json({ ok: false, error: msg });
const str = (v, max = 2000) => (v == null ? '' : String(v).trim().slice(0, max));
const num = v => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return isFinite(n) && String(v ?? '').trim() !== '' ? Math.round(n) : null; };

const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  return arr.length > max;
}
function requireAuth(req, res, next) {
  if (req.session?.user) return next();
  if (req.originalUrl.startsWith('/api/')) return bad(res, 'Please sign in.', 401);
  return res.redirect('/login.html');
}

// ---------- public ----------
app.get('/api/setup-status', (req, res) => res.json({ ok: true, setup: !adminHash, email: config.admin.email }));
app.post('/api/setup', express.json({ limit: '10kb' }), (req, res) => {
  if (limited('setup:' + req.ip, 10, 15 * 60 * 1000)) return bad(res, 'Too many attempts. Try again in 15 minutes.', 429);
  if (adminHash) return bad(res, 'A password is already set. Please sign in.', 409);
  const code = String(req.body?.code || ''), p = String(req.body?.password || '');
  const a = Buffer.from(code), b = Buffer.from(SETUP_CODE);
  if (!SETUP_CODE || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return bad(res, 'Setup code is incorrect.', 401);
  if (p.length < 10) return bad(res, 'Use at least 10 characters.');
  adminHash = bcrypt.hashSync(p, 10); setSetting('admin_hash', adminHash);
  req.session.user = { email: config.admin.email }; ok(res);
});
app.post('/api/login', express.json({ limit: '10kb' }), (req, res) => {
  if (limited('login:' + req.ip, 10, 15 * 60 * 1000)) return bad(res, 'Too many attempts. Try again in 15 minutes.', 429);
  const e = str(req.body?.email).toLowerCase(), p = String(req.body?.password || '');
  if (!adminHash || e !== config.admin.email || !bcrypt.compareSync(p, adminHash)) return bad(res, 'Email or password is incorrect.', 401);
  req.session.user = { email: e }; ok(res);
});
app.post('/api/logout', (req, res) => { req.session = null; ok(res); });

app.get('/login.html', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'login.html')));
// Always check for a newer version so changes show up right away (no stale copies on phones).
const fresh = { setHeaders: res => res.set('Cache-Control', 'no-cache') };
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets'), fresh));
app.use('/vendor/pdfjs', express.static(path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'build')));
app.use('/vendor/pdfjs-fonts', express.static(path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts')));

// ---------- public: Resend delivery events (delivered, bounced, opened...) ----------
// Signed with Svix: HMAC-SHA256 over "id.timestamp.body" using the whsec_ secret.
function svixOk(req, raw) {
  const secret = config.resend.webhookSecret; if (!secret) return false;
  const id = req.get('svix-id'), ts = req.get('svix-timestamp'), sig = req.get('svix-signature') || '';
  if (!id || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 600) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const want = crypto.createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest('base64');
  return sig.split(' ').some(p => { const v = p.split(',')[1] || ''; return v.length === want.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(want)); });
}
const EVENT = { 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.opened': 'opened', 'email.clicked': 'clicked', 'email.complained': 'marked as spam', 'email.delivery_delayed': 'delayed', 'email.failed': 'failed' };
const RANK = { simulated: 0, sent: 1, delayed: 2, delivered: 3, opened: 4, clicked: 5, bounced: 9, failed: 9, 'marked as spam': 9 };
app.post('/api/webhooks/resend', express.raw({ type: '*/*', limit: '200kb' }), (req, res) => {
  const raw = req.body ? req.body.toString('utf8') : '';
  if (!svixOk(req, raw)) return res.status(401).json({ ok: false });
  let ev; try { ev = JSON.parse(raw); } catch { return res.status(400).json({ ok: false }); }
  const status = EVENT[ev.type]; const pid = ev.data?.email_id;
  if (!status || !pid) return res.json({ ok: true });
  const em = db.prepare('SELECT * FROM emails WHERE provider_id=?').get(pid);
  if (!em) return res.json({ ok: true });
  if ((RANK[status] || 0) >= (RANK[em.status] || 0)) {
    const note = ev.data?.bounce?.message || ev.data?.bounce?.subType || '';
    db.prepare("UPDATE emails SET status=?, status_at=datetime('now'), status_note=? WHERE id=?").run(status, str(note, 300), em.id);
  }
  if (em.deal_id && ['bounced', 'failed', 'marked as spam', 'delivered', 'opened'].includes(status) && em.status !== status) {
    const what = em.kind === 'offer' ? 'Offer email' : em.kind.startsWith('followup') ? 'Follow-up' : 'Email';
    log(em.deal_id, `${what} to ${em.to_email}: ${status.toUpperCase()}${status === 'bounced' ? ' (address does not exist or rejected it)' : ''}`);
    if (status === 'bounced' && em.kind === 'offer') {
      const d = getDeal(em.deal_id);
      db.prepare("UPDATE deals SET status='Email bounced', followup1_sent=1, followup2_sent=1 WHERE id=?").run(em.deal_id);
      email.send({ dealId: em.deal_id, kind: 'bounce-notice', to: config.admin.email, subject: `Offer bounced: ${d ? d.address : ''}`,
        body: `Your offer email to ${em.to_email} for ${d ? d.address : 'this house'} bounced: the address doesn't exist or refused it.\n\nGet the right email from the ${d && /owner|fsbo/i.test((d.agent_name || '') + (d.agent_office || '')) ? 'owner' : 'agent'}, fix it on the house, and press "Send again".` }).catch(() => {});
    }
  }
  res.json({ ok: true });
});

// ---------- public: seller / listing broker signing (no login; private link) ----------
const PARTY_LABEL = { seller: 'Seller', 'listing broker': 'Listing broker', 'listing agent': 'Listing agent' };
function liveRequest(token) {
  if (!/^[a-f0-9]{48}$/.test(String(token || ''))) return { error: 'This signing link is not valid.' };
  const r = db.prepare('SELECT * FROM sign_requests WHERE token=?').get(token);
  if (!r) return { error: 'This signing link is not valid.' };
  if (r.status === 'void') return { error: 'This signing link was cancelled. Ask the buyer for a new one.' };
  if (r.status === 'pending' && new Date(r.expires_at) < new Date()) return { error: 'This signing link has expired. Ask the buyer for a new one.' };
  return { r };
}
app.get('/sign/:token', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'sign.html')));
app.get('/api/public/sign/:token', (req, res) => {
  if (limited('pub:' + req.ip, 120, 15 * 60 * 1000)) return bad(res, 'Too many requests. Try again later.', 429);
  const { r, error } = liveRequest(req.params.token); if (error) return bad(res, error, 404);
  const d = getDeal(r.deal_id); if (!d) return bad(res, 'This offer is no longer available.', 404);
  if (!r.viewed_at) { db.prepare("UPDATE sign_requests SET viewed_at=datetime('now') WHERE id=?").run(r.id); log(d.id, `${PARTY_LABEL[r.party]} opened the signing link (${r.doc_kind === 'contract' ? 'contract' : 'co-broker agreement'})`); }
  ok(res, {
    status: r.status, party: r.party, partyLabel: PARTY_LABEL[r.party], docKind: r.doc_kind,
    docLabel: r.doc_kind === 'contract' ? '"AS IS" Residential Contract for Sale and Purchase' : 'Compensation Agreement Between Brokers',
    address: d.address, city: d.city || 'Jacksonville', zip: d.zip || '', price: calc.money(calc.evaluate(d).price),
    buyer: config.signer.buyer, buyerAgent: config.signer.name, brokerage: config.signer.brokerage, expires: r.expires_at,
    signedAt: r.signed_at, hasSignedCopy: !!r.signed_document_id,
    review: r.party === 'listing agent', agentName: d.agent_name || '',
    forwarded: r.party === 'listing agent' ? db.prepare("SELECT signer_hint, email, status, created_at FROM sign_requests WHERE parent_id=? AND status!='void' ORDER BY id DESC").all(r.id) : []
  });
});
app.get('/api/public/sign/:token/pdf', (req, res) => {
  const { r, error } = liveRequest(req.params.token); if (error) return res.status(404).send(error);
  const doc = db.prepare('SELECT * FROM documents WHERE id=?').get(r.status === 'signed' && r.signed_document_id ? r.signed_document_id : r.document_id);
  if (!doc) return res.status(404).send('Not found');
  res.set('Cache-Control', 'no-store');
  if (req.query.download) return res.download(path.join(FILES, doc.stored_name), doc.filename);
  res.type('application/pdf').sendFile(path.join(FILES, doc.stored_name));
});
app.post('/api/public/sign/:token', express.json({ limit: '700kb' }), async (req, res) => {
  if (limited('pubsign:' + req.ip, 20, 15 * 60 * 1000)) return bad(res, 'Too many attempts. Try again later.', 429);
  const { r, error } = liveRequest(req.params.token); if (error) return bad(res, error, 404);
  if (r.status === 'signed') return bad(res, 'This has already been signed. Thank you!', 409);
  if (r.party === 'listing agent') return bad(res, 'This link is for reviewing. Send it to your seller to sign.', 403);
  const name = str(req.body?.name, 120);
  if (name.length < 3) return bad(res, 'Type your full name.');
  if (req.body?.consent !== true) return bad(res, 'Check the box agreeing to sign electronically.');
  const sig = dataUrlPng(req.body?.signature); if (!sig) return bad(res, 'Draw your signature.');
  const ini = dataUrlPng(req.body?.initials);
  if (r.doc_kind === 'contract' && !ini) return bad(res, 'Draw your initials.');
  const d = getDeal(r.deal_id), doc = db.prepare('SELECT * FROM documents WHERE id=?').get(r.document_id);
  if (!d || !doc) return bad(res, 'This offer is no longer available.', 404);
  const t = db.prepare('SELECT * FROM templates WHERE id=?').get(doc.template_id);
  if (!t) return bad(res, 'This paper can no longer be signed online. Please contact the buyer.', 409);
  const src = path.join(FILES, doc.stored_name);
  const { buf, placed } = await sign.stampParty(src, JSON.parse(t.fields), sig, ini);
  if (!placed) return bad(res, 'This paper has no signature line set up for you. Please contact the buyer.', 409);
  const stored = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(FILES, stored), buf);
  const kind = r.doc_kind === 'contract' ? 'executed_contract' : 'executed_cobroker';
  const fname = `${r.doc_kind === 'contract' ? 'AS IS Contract' : 'Co-broker Agreement'} - ${d.address} - fully signed.pdf`.replace(/[\\/:*?"<>|]/g, '');
  const nd = db.prepare('INSERT INTO documents (deal_id, kind, filename, stored_name, template_id) VALUES (?,?,?,?,?)').run(d.id, kind, fname, stored, doc.template_id);
  const consent = 'I agree to sign this document electronically, and my electronic signature is as binding as my handwritten signature.';
  db.prepare('INSERT INTO signatures (deal_id, document_id, signed_document_id, doc_kind, signer, consent, hash_before, hash_after, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(d.id, doc.id, nd.lastInsertRowid, r.doc_kind, `${name} (${PARTY_LABEL[r.party]})`, consent, sign.sha256(fs.readFileSync(src)), sign.sha256(buf), req.ip, str(req.get('user-agent'), 300));
  db.prepare("UPDATE sign_requests SET status='signed', signer_name=?, signed_at=datetime('now'), signed_document_id=?, ip=?, user_agent=? WHERE id=?").run(name, nd.lastInsertRowid, req.ip, str(req.get('user-agent'), 300), r.id);
  if (r.doc_kind === 'contract') db.prepare("UPDATE deals SET executed=1, status='Under contract', updated_at=datetime('now') WHERE id=?").run(d.id);
  log(d.id, `${PARTY_LABEL[r.party]} ${name} signed the ${r.doc_kind === 'contract' ? 'contract online → Under contract' : 'co-broker agreement online'}`);
  // Copies: William always; the signer if we have their email
  const att = [{ filename: fname, path: path.join(FILES, stored) }];
  const what = r.doc_kind === 'contract' ? 'contract' : 'co-broker agreement';
  email.send({ dealId: d.id, kind: 'signed-notice', to: config.admin.email, subject: `Signed: ${d.address} (${what})`,
    body: `${name} (${PARTY_LABEL[r.party].toLowerCase()}) signed the ${what} for ${d.address} online.\n\n${r.doc_kind === 'contract' ? 'The house is now Under contract in the back office. Next: put the fully signed contract in dotloop for Dalton Wade.\n\n' : ''}The fully signed copy is attached.`, attachments: att }).catch(() => {});
  if (r.party === 'seller' && r.parent_id && d.agent_email && d.agent_email !== r.email) email.send({ dealId: d.id, kind: 'signed-copy', to: d.agent_email, subject: `Your seller signed: ${d.address}`,
    body: `Hi ${(d.agent_name || '').split(' ')[0] || 'there'},\n\n${name} signed the contract for ${d.address}. The fully signed copy is attached.\n\n${config.signer.name}\n${config.signer.brokerage}`, attachments: att }).catch(() => {});
  if (r.email) email.send({ dealId: d.id, kind: 'signed-copy', to: r.email, subject: `Your signed copy: ${d.address}`,
    body: `Thank you. Attached is your fully signed copy of the ${what} for ${d.address}.\n\n${config.signer.name}\n${config.signer.brokerage}`, attachments: att }).catch(() => {});
  ok(res);
});

// Listing agent sends the contract on to the seller (by email from the back office, or a link to text).
app.post('/api/public/sign/:token/forward', express.json({ limit: '20kb' }), async (req, res) => {
  if (limited('pubfwd:' + req.ip, 15, 15 * 60 * 1000)) return bad(res, 'Too many attempts. Try again later.', 429);
  const { r, error } = liveRequest(req.params.token); if (error) return bad(res, error, 404);
  if (r.party !== 'listing agent') return bad(res, 'Not allowed.', 403);
  const d = getDeal(r.deal_id), doc = db.prepare('SELECT * FROM documents WHERE id=?').get(r.document_id);
  if (!d || !doc) return bad(res, 'This offer is no longer available.', 404);
  if (d.executed) return bad(res, 'The seller has already signed.', 409);
  const sellerName = str(req.body?.sellerName, 120), sellerEmail = str(req.body?.sellerEmail, 200).toLowerCase(), note = str(req.body?.note, 1000);
  const textOnly = req.body?.textOnly === true;
  if (!sellerName) return bad(res, "Type the seller's name.");
  if (!textOnly && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sellerEmail)) return bad(res, "Type the seller's email, or choose to text the link yourself.");
  // one open seller link at a time
  db.prepare("UPDATE sign_requests SET status='void' WHERE deal_id=? AND party='seller' AND status='pending'").run(d.id);
  const s2 = newRequest(d, doc, 'contract', 'seller', sellerEmail, r.id, sellerName);
  const url = `${baseUrl(req)}/sign/${s2.token}`;
  const agent = d.agent_name || 'Your agent';
  if (!textOnly) {
    const sent = await email.send({ dealId: d.id, kind: 'seller-sign', to: sellerEmail,
      subject: `Please review and sign: offer on ${d.address}`,
      body: `Hi ${sellerName.split(' ')[0]},\n\n${agent} reviewed this offer on ${d.address} and is sending it to you to sign.${note ? `\n\nNote from ${agent}: ${note}` : ''}\n\nReview and sign online here, no account needed:\n${url}\n\nIf you have questions about the offer, call or text ${agent}${d.agent_phone ? ` at ${d.agent_phone}` : ''}.\n\n${config.signer.name}\n${config.signer.buyer}` });
    if (!sent.ok) return bad(res, 'Could not send the email: ' + sent.error, 502);
  }
  log(d.id, `${agent} sent the contract to the seller (${sellerName}${sellerEmail ? ', ' + sellerEmail : ', link to text'})`);
  email.send({ dealId: d.id, kind: 'agent-forwarded', to: config.admin.email, subject: `Sent to seller: ${d.address}`,
    body: `${agent} reviewed your offer on ${d.address} and sent it to the seller, ${sellerName}${sellerEmail ? ` (${sellerEmail})` : ' (by text)'}, to sign online.\n\nYou'll get an email the moment the seller signs.` }).catch(() => {});
  ok(res, { url, emailed: !textOnly });
});

app.use(requireAuth);
app.use(express.static(path.join(__dirname, '..', 'public'), fresh));
leads.privateRoutes(app);

// ---------- helpers ----------
function baseUrl(req) { return config.appUrl.includes('localhost') && req ? `${req.protocol}://${req.get('host')}` : config.appUrl; }
// One private link per paper the other side still needs to sign (reuses an open one).
const isFsbo = d => !!d.fsbo || /owner|fsbo|by owner/i.test(`${d.agent_name || ''} ${d.agent_office || ''} ${d.mls || ''}`);
function newRequest(d, doc, kind, party, emailTo, parentId = null, hint = '') {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sign_requests (token, deal_id, document_id, doc_kind, party, email, expires_at, parent_id, signer_hint) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(token, d.id, doc.id, kind, party, emailTo || '', new Date(Date.now() + 14 * 864e5).toISOString(), parentId, hint);
  return db.prepare('SELECT * FROM sign_requests WHERE token=?').get(token);
}
// For-sale-by-owner: the owner signs directly. Listed with an agent: the agent gets a review link
// and sends the contract on to the seller from there; the listing broker signs the co-broker agreement.
function signLinks(d, req) {
  const out = [];
  const fsbo = isFsbo(d);
  for (const [kind, party] of [['contract', fsbo ? 'seller' : 'listing agent'], ['cobroker', 'listing broker']]) {
    const doc = db.prepare('SELECT * FROM documents WHERE deal_id=? AND kind=? ORDER BY id DESC').get(d.id, 'signed_' + kind);
    if (!doc || !doc.template_id) continue;
    const t = db.prepare('SELECT fields FROM templates WHERE id=?').get(doc.template_id);
    if (!t || !JSON.parse(t.fields).some(f => f.source === 'counterparty_signature')) continue;
    if (kind === 'cobroker' && fsbo) continue;
    let r = db.prepare("SELECT * FROM sign_requests WHERE deal_id=? AND document_id=? AND party=? AND status='pending' AND expires_at > ?").get(d.id, doc.id, party, new Date().toISOString());
    if (!r) r = newRequest(d, doc, kind, party, d.agent_email);
    out.push({ kind, party, url: `${baseUrl(req)}/sign/${r.token}` });
  }
  return out;
}

const DOC_LABEL = { cover: 'Cover letter', contract: 'Contract (not signed yet)', cobroker: 'Co-broker agreement (not signed yet)', signed_contract: 'Signed contract', signed_cobroker: 'Signed co-broker agreement', executed_contract: 'Contract signed by the seller', executed_cobroker: 'Co-broker agreement signed by listing broker', pof: 'Proof of funds', other: 'Other' };
const FILES = path.join(config.dataDir, 'files');
const upload = multer({ dest: FILES, limits: { fileSize: 15 * 1024 * 1024 } });
const getDeal = id => db.prepare('SELECT * FROM deals WHERE id=?').get(id);
const docsFor = id => db.prepare('SELECT id, kind, filename, created_at FROM documents WHERE deal_id=? ORDER BY id DESC').all(id);
const mondayOf = (d = new Date()) => { const x = new Date(d.toLocaleString('en-US', { timeZone: 'America/New_York' })); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); return x.toISOString().slice(0, 10); };
const addBusinessDays = (date, n) => { const d = new Date(date); let added = 0; while (added < n) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) added++; } d.setHours(14, 0, 0, 0); return d.toISOString(); };
function withEval(d, s) { return { ...d, eval: calc.evaluate(d, s), docs: docsFor(d.id).map(x => x.kind) }; }

const EDITABLE = {
  text: ['address', 'city', 'zip', 'mls', 'parcel', 'photo_url', 'listing_url', 'beds', 'baths', 'year_built', 'repair_level', 'agent_name', 'agent_email', 'agent_phone', 'agent_office', 'notes', 'use_for', 'residency', 'residency_note', 'comps_basis', 'comp1', 'comp2', 'comp3', 'asis_comp', 'realtor_check', 'status', 'loop_url', 'seller_name', 'county', 'cobroker_fee', 'legal_desc', 'arv_contingency'],
  num: ['list_price', 'arv', 'sqft', 'dom', 'agreed_price'],
  bool: ['residency_verified', 'comps_weak', 'contract_signed', 'in_dotloop', 'fsbo']
};
const CHOICES = {
  repair_level: ['Light', 'Medium', 'Heavy'], use_for: ['SO housing', 'Other use'],
  residency: ['Not checked', 'Clear', '1,000 ft OK only', 'Too close'],
  realtor_check: ['Not checked', 'Active – matches', 'Price changed', 'Pending / sold'],
  status: ['To review', 'Picked', 'Offer sent', 'Email bounced', 'Following up', 'Countered', 'Under contract', 'Closed', 'Dead']
};

// ---------- summary (home screen) ----------
app.get('/api/summary', (req, res) => {
  const s = calc.settings();
  const deals = db.prepare('SELECT * FROM deals').all().map(d => withEval(d, s));
  const active = deals.filter(d => !['Closed', 'Dead'].includes(d.status));
  const week = mondayOf();
  const sentThisWeek = deals.filter(d => d.offer_sent_at && d.offer_sent_at.slice(0, 10) >= week).length;
  const today = [];
  const now = new Date().toISOString();
  for (const d of active) {
    if (d.status === 'Countered') today.push({ id: d.id, text: `Answer the counteroffer on ${d.address}`, tone: 'urgent' });
    if (d.picked_week === week && !d.offer_sent_at) today.push({ id: d.id, text: `${d.eval.next.label}: ${d.address}`, tone: 'do' });
    if (['Offer sent', 'Following up'].includes(d.status)) {
      const nextF = !d.followup1_sent ? d.followup1_at : !d.followup2_sent ? d.followup2_at : '';
      if (nextF && nextF.slice(0, 10) <= now.slice(0, 10)) today.push({ id: d.id, text: `Follow-up going to ${d.agent_name || 'the agent'} on ${d.address}`, tone: 'info' });
    }
  }
  ok(res, {
    mode: email.mode(),
    week,
    piles: {
      GO: active.filter(d => d.eval.decision === 'GO').length,
      CHECK: active.filter(d => d.eval.decision === 'CHECK').length,
      PASS: active.filter(d => d.eval.decision === 'PASS').length
    },
    sentThisWeek, weeklyGoal: s.weekly_goal,
    pickedThisWeek: deals.filter(d => d.picked_week === week).length,
    underContract: deals.filter(d => d.status === 'Under contract').length, cogoMax: s.cogo_max_houses,
    today
  });
});

// ---------- deals ----------
app.get('/api/deals', (req, res) => {
  const s = calc.settings();
  let deals = db.prepare('SELECT * FROM deals ORDER BY id').all().map(d => withEval(d, s));
  const pile = str(req.query.pile);
  if (pile === 'week') deals = deals.filter(d => d.picked_week === mondayOf());
  else if (pile) deals = deals.filter(d => d.eval.decision === pile && !['Closed', 'Dead'].includes(d.status));
  const order = { GO: 0, CHECK: 1, PASS: 2 };
  deals.sort((a, b) => order[a.eval.decision] - order[b.eval.decision] || (b.eval.pctList || 0) - (a.eval.pctList || 0));
  ok(res, { deals, choices: CHOICES });
});

app.get('/api/deals/:id', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  ok(res, {
    deal: withEval(d), choices: CHOICES,
    documents: docsFor(d.id),
    activity: db.prepare('SELECT text, at FROM activity WHERE deal_id=? ORDER BY id DESC LIMIT 60').all(d.id),
    emails: db.prepare('SELECT kind, to_email, subject, mode, error, at FROM emails WHERE deal_id=? ORDER BY id DESC').all(d.id),
    hasDefaultPof: !!getSetting('default_pof'),
    templates: db.prepare('SELECT id, kind, filename FROM templates ORDER BY id').all(),
    hasSignature: !!getSetting('signature_png'),
    signatures: db.prepare('SELECT doc_kind, signer, at, hash_after FROM signatures WHERE deal_id=? ORDER BY id DESC').all(d.id),
    docLabels: DOC_LABEL,
    fsbo: isFsbo(d),
    emails: db.prepare('SELECT id, kind, to_email, subject, mode, status, status_at, status_note, error, at FROM emails WHERE deal_id=? ORDER BY id DESC LIMIT 20').all(d.id),
    tracking: !!config.resend.webhookSecret,
    signRequests: db.prepare('SELECT id, doc_kind, party, status, signer_name, signer_hint, email, signed_at, viewed_at, expires_at, token, created_at FROM sign_requests WHERE deal_id=? ORDER BY id DESC').all(d.id)
      .map(x => ({ ...x, url: `${baseUrl(req)}/sign/${x.token}`, token: undefined }))
  });
});

app.post('/api/deals', express.json({ limit: '50kb' }), (req, res) => {
  const b = req.body || {};
  if (!str(b.address)) return bad(res, 'Address is required.');
  const fsbo = b.fsbo === true || b.fsbo === 'on' || b.fsbo === '1';
  const r = db.prepare('INSERT INTO deals (address, zip, mls, list_price, arv, sqft, repair_level, fsbo, agent_office) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(str(b.address, 200), str(b.zip, 10), str(b.mls, 20), num(b.list_price) || 0, num(b.arv) || 0, num(b.sqft) || 0, CHOICES.repair_level.includes(b.repair_level) ? b.repair_level : 'Medium', fsbo ? 1 : 0, fsbo ? 'For sale by owner (no broker)' : '');
  log(r.lastInsertRowid, 'Added by hand');
  ok(res, { id: r.lastInsertRowid });
});

app.patch('/api/deals/:id', express.json({ limit: '50kb' }), (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  const b = req.body || {}, sets = [], vals = [], changes = [];
  for (const k of EDITABLE.text) if (k in b) {
    const v = str(b[k]);
    if (CHOICES[k] && !CHOICES[k].includes(v)) return bad(res, `Invalid ${k}`);
    if (v !== String(d[k] ?? '')) { sets.push(`${k}=?`); vals.push(v); changes.push(k); }
  }
  for (const k of EDITABLE.num) if (k in b) { const v = num(b[k]); if (v !== d[k]) { sets.push(`${k}=?`); vals.push(v); changes.push(k); } }
  for (const k of EDITABLE.bool) if (k in b) { const v = b[k] ? 1 : 0; if (v !== d[k]) { sets.push(`${k}=?`); vals.push(v); changes.push(k); } }
  if ('realtor_check' in b && b.realtor_check !== d.realtor_check) { sets.push('realtor_checked_on=?'); vals.push(new Date().toISOString().slice(0, 10)); }
  if (!sets.length) return ok(res);
  db.prepare(`UPDATE deals SET ${sets.join(',')}, updated_at=datetime('now') WHERE id=?`).run(...vals, d.id);
  const labels = { residency_verified: b.residency_verified ? 'Address verified with JSO/probation' : 'Address verification removed', contract_signed: b.contract_signed ? 'Marked contract signed' : 'Contract unsigned', in_dotloop: b.in_dotloop ? 'Signed contract put in dotloop for the broker' : 'Unmarked: in dotloop', fsbo: b.fsbo ? 'Marked for sale by owner (no co-broker agreement)' : 'Marked listed with an agent' };
  log(d.id, changes.map(c => labels[c] || (c === 'status' ? `Status → ${b.status}` : c === 'realtor_check' ? `realtor.com check → ${b.realtor_check}` : c === 'residency' ? `Residency → ${b.residency}` : `Updated ${c.replace(/_/g, ' ')}`)).join('; '));
  ok(res);
});

app.delete('/api/deals/:id', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  for (const doc of db.prepare('SELECT stored_name FROM documents WHERE deal_id=?').all(d.id)) fs.rm(path.join(FILES, doc.stored_name), () => {});
  db.prepare('DELETE FROM deals WHERE id=?').run(d.id); ok(res);
});

// Pick / unpick for this week's offers
app.post('/api/deals/:id/pick', express.json(), (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  const s = calc.settings(), week = mondayOf();
  if (d.picked_week === week) {
    db.prepare("UPDATE deals SET picked_week='', status=CASE WHEN status='Picked' THEN 'To review' ELSE status END WHERE id=?").run(d.id);
    log(d.id, 'Removed from this week'); return ok(res);
  }
  const e = calc.evaluate(d, s);
  if (e.decision === 'PASS' && !req.body?.force) return bad(res, `This house is a skip: ${e.why}`);
  const n = db.prepare('SELECT COUNT(*) n FROM deals WHERE picked_week=?').get(week).n;
  if (n >= s.weekly_goal && !req.body?.force) return bad(res, `You already picked ${n} houses this week (goal ${s.weekly_goal}).`);
  db.prepare("UPDATE deals SET picked_week=?, status=CASE WHEN status='To review' THEN 'Picked' ELSE status END WHERE id=?").run(week, d.id);
  log(d.id, `Picked for the week of ${week}`); ok(res);
});

// ---------- documents ----------
app.post('/api/deals/:id/documents', upload.single('file'), (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  const kind = str(req.body?.kind);
  if (!DOC_LABEL[kind]) return bad(res, 'Pick what kind of document this is.');
  if (!req.file) return bad(res, 'Choose a file.');
  db.prepare('INSERT INTO documents (deal_id, kind, filename, stored_name, mime) VALUES (?,?,?,?,?)').run(d.id, kind, str(req.file.originalname, 200), req.file.filename, req.file.mimetype);
  if (kind === 'signed_contract') db.prepare('UPDATE deals SET contract_signed=1 WHERE id=?').run(d.id);
  if (kind === 'executed_contract') db.prepare("UPDATE deals SET executed=1, status='Under contract' WHERE id=?").run(d.id);
  log(d.id, `Added ${DOC_LABEL[kind].toLowerCase()}: ${req.file.originalname}${kind === 'executed_contract' ? ' → Under contract' : ''}`);
  ok(res);
});
app.post('/api/deals/:id/use-default-pof', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  const def = getSetting('default_pof'); if (!def) return bad(res, 'Upload your Cogo letter under Settings first.');
  const { stored, filename } = JSON.parse(def);
  const copy = crypto.randomBytes(16).toString('hex');
  fs.copyFileSync(path.join(FILES, stored), path.join(FILES, copy));
  db.prepare("INSERT INTO documents (deal_id, kind, filename, stored_name) VALUES (?, 'pof', ?, ?)").run(d.id, filename, copy);
  log(d.id, `Added proof of funds: ${filename} (saved Cogo letter)`); ok(res);
});
app.get('/api/documents/:id', (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id=?').get(req.params.id); if (!doc) return res.sendStatus(404);
  res.download(path.join(FILES, doc.stored_name), doc.filename);
});
app.delete('/api/documents/:id', (req, res) => {
  const doc = db.prepare('SELECT * FROM documents WHERE id=?').get(req.params.id); if (!doc) return bad(res, 'Not found', 404);
  fs.rm(path.join(FILES, doc.stored_name), () => {});
  db.prepare('DELETE FROM documents WHERE id=?').run(doc.id);
  if (doc.kind === 'executed_contract' && !db.prepare("SELECT 1 FROM documents WHERE deal_id=? AND kind='executed_contract'").get(doc.deal_id)) db.prepare('UPDATE deals SET executed=0 WHERE id=?').run(doc.deal_id);
  if (doc.kind === 'signed_contract' && !db.prepare("SELECT 1 FROM documents WHERE deal_id=? AND kind='signed_contract'").get(doc.deal_id)) db.prepare('UPDATE deals SET contract_signed=0 WHERE id=?').run(doc.deal_id);
  log(doc.deal_id, `Removed ${doc.filename}`); ok(res);
});

// Contract fill sheet: every value to enter in the dotloop AS IS template for this house
app.get('/api/deals/:id/fill-sheet', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return res.sendStatus(404);
  const e = calc.evaluate(d), m = calc.money;
  const closeBy = new Date(Date.now() + 28 * 864e5).toLocaleDateString('en-US');
  const rows = [
    ['dotloop template', 'Dalton Wade "Residential : Buyer" loop, Florida Realtors/Florida Bar AS IS contract (copy of the 277 E 46th St contract)'],
    ['Buyer', config.signer.buyer], ['Seller', '(from the listing / tax record)'],
    ['Property address', `${d.address}, ${d.city}, FL ${d.zip}`], ['Parcel ID', d.parcel], ['MLS #', d.mls],
    ['Purchase price', m(e.price)], ['Deposit', '$1,000 held by Landmark Title'],
    ['Title and closing agent', 'Landmark Title (lines 34-35: address, phone, email)'],
    ['Inspection period and financing box', 'Same as the 277 E 46th St contract'],
    ['Closing date', `On or before ${closeBy}`], ['Time for acceptance', '3 business days'],
    ['Additional terms', `Buyer's member, ${config.signer.name}, is a licensed Florida real estate sales associate with ${config.signer.brokerage}, buying for his own account and not representing the seller.`],
    ['Listing agent', [d.agent_name, d.agent_office, d.agent_email, d.agent_phone].filter(Boolean).join(' · ')],
    ['Attach', 'Cogo Capital proof of funds']
  ];
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.type('html').send(`<!DOCTYPE html><meta charset="utf-8"><title>Contract fill sheet · ${esc(d.address)}</title><link rel="stylesheet" href="/assets/app.css"><body class="sheet"><h1>Contract fill sheet</h1><p>${esc(d.address)} · prepared ${new Date().toLocaleDateString('en-US')}</p><table>${rows.map(r => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td></tr>`).join('')}</table><p class="note">Enter these in dotloop, sign, download the signed contract and upload it on this house's page.</p></body>`);
});

// Send the signed contract + proof of funds to the agent
app.post('/api/deals/:id/send', express.json(), async (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  if (d.offer_sent_at && !req.body?.again) return bad(res, 'This offer was already sent.');
  const signed = db.prepare("SELECT * FROM documents WHERE deal_id=? AND kind='signed_contract' ORDER BY id DESC").get(d.id);
  const pof = db.prepare("SELECT * FROM documents WHERE deal_id=? AND kind='pof' ORDER BY id DESC").get(d.id);
  if (!signed) return bad(res, 'Upload the signed contract first.');
  if (!pof) return bad(res, 'Add the Cogo proof of funds first.');
  if (!d.agent_email) return bad(res, isFsbo(d) ? "Add the owner's email first (Agent email box), or press Make signing link and text it." : "Add the listing agent's email first.");
  const cob = db.prepare("SELECT * FROM documents WHERE deal_id=? AND kind='signed_cobroker' ORDER BY id DESC").get(d.id);
  if (!cob && !isFsbo(d) && db.prepare("SELECT 1 FROM templates WHERE kind='cobroker'").get() && !req.body?.skipCobroker) return bad(res, 'Sign the co-broker agreement first.');
  // Cover letter goes first: agent version or for-sale-by-owner version
  const coverBuf = await cover.build(d, { fsbo: isFsbo(d), signaturePng: dataUrlPng(getSetting('signature_png')) });
  for (const old of db.prepare("SELECT * FROM documents WHERE deal_id=? AND kind='cover'").all(d.id)) { fs.rm(path.join(FILES, old.stored_name), () => {}); db.prepare('DELETE FROM documents WHERE id=?').run(old.id); }
  const coverStored = crypto.randomBytes(16).toString('hex'), coverName = `Cover Letter - ${d.address}.pdf`.replace(/[\\/:*?"<>|]/g, '');
  fs.writeFileSync(path.join(FILES, coverStored), coverBuf);
  db.prepare("INSERT INTO documents (deal_id, kind, filename, stored_name) VALUES (?, 'cover', ?, ?)").run(d.id, coverName, coverStored);
  const e = calc.evaluate(d);
  const links = signLinks(d, req);
  const { subject, body } = email.offerEmail(d, e.price, !!cob, links, isFsbo(d));
  const r = await email.send({ dealId: d.id, kind: 'offer', to: d.agent_email, subject, body, attachments: [
    { filename: coverName, path: path.join(FILES, coverStored) },
    { filename: signed.filename, path: path.join(FILES, signed.stored_name) },
    ...(cob ? [{ filename: cob.filename, path: path.join(FILES, cob.stored_name) }] : []),
    { filename: pof.filename, path: path.join(FILES, pof.stored_name) }
  ] });
  if (!r.ok) return bad(res, r.error);
  const s = calc.settings(), now = new Date();
  db.prepare("UPDATE deals SET offer_sent_at=?, followup1_at=?, followup2_at=?, followup1_sent=0, followup2_sent=0, status='Offer sent', updated_at=datetime('now') WHERE id=?")
    .run(now.toISOString(), addBusinessDays(now, s.followup1_days), addBusinessDays(now, s.followup2_days), d.id);
  ok(res, { mode: r.mode });
});

// ---------- import (Offer Tracker / MLS CSV) ----------
app.post('/api/import', upload.single('file'), (req, res) => {
  if (!req.file) return bad(res, 'Choose a CSV file.');
  let rows;
  try { rows = parse(fs.readFileSync(req.file.path), { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true }); }
  catch { return bad(res, 'That file could not be read as CSV.'); }
  finally { fs.rm(req.file.path, () => {}); }
  const pick = (r, ...names) => { for (const n of names) for (const k of Object.keys(r)) if (k.toLowerCase().replace(/[^a-z0-9#]/g, '') === n.toLowerCase().replace(/[^a-z0-9#]/g, '')) return r[k]; return ''; };
  let added = 0, updated = 0;
  for (const r of rows) {
    const address = str(pick(r, 'Address', 'Full Address', 'Street Address'), 200).replace(/, Jacksonville, FL \d{5}$/i, '');
    if (!address) continue;
    const mls = str(pick(r, 'MLS #', 'MLS', 'MLS Number', 'Listing ID'), 20).replace(/^'/, '');
    const data = {
      address, mls, zip: str(pick(r, 'Zip', 'Postal Code', 'ZIP'), 10),
      list_price: num(pick(r, 'List Price', 'Current Price', 'Price')) || 0, arv: num(pick(r, 'ARV', 'After Repair Value')) || 0,
      sqft: num(pick(r, 'Sq Ft', 'Living Area', 'SqFt')) || 0, dom: num(pick(r, 'Days on Market', 'DOM', 'CDOM')) || 0,
      agent_name: str(pick(r, 'Listing Agent', 'List Agent Full Name', 'Agent')), agent_email: str(pick(r, 'Agent Email', 'List Agent Email')), agent_phone: str(pick(r, 'Agent Phone', 'List Agent Phone'))
    };
    const lvl = str(pick(r, 'Repair Level')); if (CHOICES.repair_level.includes(lvl)) data.repair_level = lvl;
    const existing = mls ? db.prepare('SELECT id FROM deals WHERE mls=?').get(mls) : db.prepare('SELECT id FROM deals WHERE address=?').get(address);
    if (existing) {
      const keys = Object.keys(data).filter(k => data[k] !== '' && data[k] !== 0);
      if (keys.length) db.prepare(`UPDATE deals SET ${keys.map(k => `${k}=@${k}`).join(',')}, updated_at=datetime('now') WHERE id=@id`).run({ ...data, id: existing.id });
      log(existing.id, 'Updated from import'); updated++;
    } else {
      const cols = Object.keys(data);
      const rr = db.prepare(`INSERT INTO deals (${cols.join(',')}) VALUES (${cols.map(c => '@' + c).join(',')})`).run(data);
      log(rr.lastInsertRowid, 'Imported from CSV'); added++;
    }
  }
  ok(res, { added, updated });
});

// ---------- settings ----------
app.get('/api/settings', (req, res) => {
  const def = getSetting('default_pof');
  ok(res, { settings: calc.settings(), defaultPof: def ? JSON.parse(def).filename : '', mode: email.mode(), from: config.email.from });
});
app.post('/api/settings', express.json({ limit: '10kb' }), (req, res) => { calc.saveSettings(req.body || {}); ok(res); });
app.post('/api/settings/pof', upload.single('file'), (req, res) => {
  if (!req.file) return bad(res, 'Choose a file.');
  const old = getSetting('default_pof'); if (old) fs.rm(path.join(FILES, JSON.parse(old).stored), () => {});
  setSetting('default_pof', JSON.stringify({ stored: req.file.filename, filename: str(req.file.originalname, 200) }));
  ok(res);
});

// ---------- offer papers: templates, signature, build, sign ----------
const dataUrlPng = v => { const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(v || '')); return m ? Buffer.from(m[1], 'base64') : null; };
const KIND_NAME = { contract: 'contract', cobroker: 'co-broker agreement' };

app.get('/api/templates', (req, res) => ok(res, {
  templates: db.prepare('SELECT * FROM templates ORDER BY id').all().map(t => ({ ...t, fields: JSON.parse(t.fields) })),
  sources: sign.SOURCES
}));
app.post('/api/templates', upload.single('file'), async (req, res) => {
  const kind = str(req.body?.kind);
  if (!KIND_NAME[kind]) return bad(res, 'Pick contract or co-broker agreement.');
  if (!req.file) return bad(res, 'Choose a PDF.');
  let pages;
  try { pages = await sign.pageCount(req.file.path); } catch { fs.rm(req.file.path, () => {}); return bad(res, 'That file could not be read as a PDF.'); }
  for (const old of db.prepare('SELECT * FROM templates WHERE kind=?').all(kind)) { fs.rm(path.join(FILES, old.stored_name), () => {}); db.prepare('DELETE FROM templates WHERE id=?').run(old.id); }
  // Known form? Put the boxes in for him.
  let fields = [], preset = '';
  if (kind === 'contract' && pages === 13 && /ASIS-7/i.test(req.file.originalname)) { fields = presets.asis7x(); preset = 'ASIS-7x'; }
  const r = db.prepare('INSERT INTO templates (kind, filename, stored_name, pages, fields) VALUES (?,?,?,?,?)').run(kind, str(req.file.originalname, 200), req.file.filename, pages, JSON.stringify(fields));
  ok(res, { id: r.lastInsertRowid, preset });
});
app.get('/api/templates/:id/file', (req, res) => {
  const t = db.prepare('SELECT * FROM templates WHERE id=?').get(req.params.id); if (!t) return res.sendStatus(404);
  res.type('application/pdf').sendFile(path.join(FILES, t.stored_name));
});
app.put('/api/templates/:id/fields', express.json({ limit: '200kb' }), (req, res) => {
  const t = db.prepare('SELECT * FROM templates WHERE id=?').get(req.params.id); if (!t) return bad(res, 'Not found', 404);
  const clamp = n => Math.min(1, Math.max(0, Number(n) || 0));
  const fields = (Array.isArray(req.body?.fields) ? req.body.fields : []).slice(0, 400)
    .filter(f => sign.SOURCES[f.source])
    .map(f => ({ page: Math.max(0, Math.min(t.pages - 1, parseInt(f.page) || 0)), x: clamp(f.x), y: clamp(f.y), w: clamp(f.w), h: clamp(f.h), source: f.source, text: str(f.text, 500), size: Math.min(14, Math.max(6, Number(f.size) || 10)), ...(f.ruled && typeof f.ruled === 'object' && (Math.abs(clamp(f.x) - (Number(f.ruled.x) || 0) / 612) < 0.002 && Math.abs(clamp(f.y) - 64 / 792) < 0.002) ? { ruled: f.ruled } : {}) }));
  db.prepare('UPDATE templates SET fields=? WHERE id=?').run(JSON.stringify(fields), t.id);
  ok(res, { count: fields.length });
});
app.delete('/api/templates/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM templates WHERE id=?').get(req.params.id); if (!t) return bad(res, 'Not found', 404);
  fs.rm(path.join(FILES, t.stored_name), () => {}); db.prepare('DELETE FROM templates WHERE id=?').run(t.id); ok(res);
});

app.get('/api/settings/signature', (req, res) => ok(res, { signature: getSetting('signature_png') || '', initials: getSetting('initials_png') || '' }));
app.post('/api/settings/signature', express.json({ limit: '600kb' }), (req, res) => {
  const sig = req.body?.signature, ini = req.body?.initials;
  if (!dataUrlPng(sig)) return bad(res, 'Draw your signature first.');
  setSetting('signature_png', sig);
  if (dataUrlPng(ini)) setSetting('initials_png', ini);
  ok(res);
});

// Build the unsigned offer papers for one house from the saved templates
app.post('/api/deals/:id/build', async (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  const temps = db.prepare('SELECT * FROM templates ORDER BY id').all();
  if (!temps.some(t => t.kind === 'contract')) return bad(res, 'Upload the blank AS IS contract under Settings → Offer papers first.');
  if (d.offer_sent_at) return bad(res, 'This offer was already sent.');
  const made = [];
  const fsboDeal = isFsbo(d);
  if (fsboDeal) for (const old of db.prepare("SELECT * FROM documents WHERE deal_id=? AND kind IN ('cobroker','signed_cobroker')").all(d.id)) { fs.rm(path.join(FILES, old.stored_name), () => {}); db.prepare('DELETE FROM documents WHERE id=?').run(old.id); }
  for (const t of temps) {
    if (t.kind === 'cobroker' && fsboDeal) continue;
    const fields = JSON.parse(t.fields);
    if (!fields.length) return bad(res, `Set up the boxes on the ${KIND_NAME[t.kind]} first (Settings → Offer papers).`);
    for (const old of db.prepare('SELECT * FROM documents WHERE deal_id=? AND kind IN (?, ?)').all(d.id, t.kind, 'signed_' + t.kind)) { fs.rm(path.join(FILES, old.stored_name), () => {}); db.prepare('DELETE FROM documents WHERE id=?').run(old.id); }
    const buf = await sign.fill(path.join(FILES, t.stored_name), fields, d);
    const stored = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(FILES, stored), buf);
    const name = `${t.kind === 'contract' ? 'AS IS Contract' : 'Co-broker Agreement'} - ${d.address}.pdf`.replace(/[\\/:*?"<>|]/g, '');
    db.prepare('INSERT INTO documents (deal_id, kind, filename, stored_name, template_id) VALUES (?,?,?,?,?)').run(d.id, t.kind, name, stored, t.id);
    made.push(KIND_NAME[t.kind]);
  }
  db.prepare('UPDATE deals SET contract_signed=0 WHERE id=?').run(d.id);
  log(d.id, `Built the ${made.join(' and ')} (${calc.money(calc.evaluate(d).price)})`);
  ok(res, { made });
});

// Sign every unsigned paper for this house with the saved signature
app.post('/api/deals/:id/sign', express.json(), async (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  if (req.body?.consent !== true) return bad(res, 'Check the box agreeing to sign electronically.');
  const sig = dataUrlPng(getSetting('signature_png')); if (!sig) return bad(res, 'Draw and save your signature under Settings first.');
  const ini = dataUrlPng(getSetting('initials_png'));
  const docs = db.prepare("SELECT * FROM documents WHERE deal_id=? AND kind IN ('contract','cobroker') AND template_id IS NOT NULL").all(d.id);
  if (!docs.length) return bad(res, 'Build the offer papers first.');
  const consent = 'I agree to sign these documents electronically, and my electronic signature is as binding as my handwritten signature.';
  for (const doc of docs) {
    const t = db.prepare('SELECT * FROM templates WHERE id=?').get(doc.template_id);
    if (!t) return bad(res, 'The template for this paper was replaced. Build the offer papers again.');
    const src = path.join(FILES, doc.stored_name);
    const { buf, placed } = await sign.stamp(src, JSON.parse(t.fields), sig, ini);
    if (!placed) return bad(res, `The ${KIND_NAME[doc.kind]} has no signature box. Add one under Settings → Offer papers.`);
    const stored = crypto.randomBytes(16).toString('hex');
    fs.writeFileSync(path.join(FILES, stored), buf);
    const kind = 'signed_' + doc.kind;
    const r = db.prepare('INSERT INTO documents (deal_id, kind, filename, stored_name, template_id) VALUES (?,?,?,?,?)').run(d.id, kind, doc.filename.replace('.pdf', ' - signed.pdf'), stored, doc.template_id);
    db.prepare('INSERT INTO signatures (deal_id, document_id, signed_document_id, doc_kind, signer, consent, hash_before, hash_after, ip, user_agent) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(d.id, doc.id, r.lastInsertRowid, doc.kind, `${config.signer.name} for ${config.signer.buyer}`, consent, sign.sha256(fs.readFileSync(src)), sign.sha256(buf), req.ip, str(req.get('user-agent'), 300));
  }
  db.prepare('UPDATE deals SET contract_signed=1 WHERE id=?').run(d.id);
  log(d.id, `Signed electronically: ${docs.map(x => KIND_NAME[x.kind]).join(' and ')}`);
  ok(res);
});

// Signing record (who, when, consent, file fingerprints)
app.get('/api/deals/:id/signing-record', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return res.sendStatus(404);
  const rows = db.prepare('SELECT * FROM signatures WHERE deal_id=? ORDER BY id').all(d.id);
  const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.type('html').send(`<!DOCTYPE html><meta charset="utf-8"><title>Signing record · ${esc(d.address)}</title><link rel="stylesheet" href="/assets/app.css"><body class="sheet"><h1>Signing record</h1><p>${esc(d.address)}</p>${rows.map(r => `<table><tr><th>Document</th><td>${esc(KIND_NAME[r.doc_kind])}</td></tr><tr><th>Signed by</th><td>${esc(r.signer)}</td></tr><tr><th>When (UTC)</th><td>${esc(r.at)}</td></tr><tr><th>Agreement</th><td>${esc(r.consent)}</td></tr><tr><th>IP address</th><td>${esc(r.ip)}</td></tr><tr><th>Device</th><td>${esc(r.user_agent)}</td></tr><tr><th>File fingerprint before signing</th><td><code>${esc(r.hash_before)}</code></td></tr><tr><th>File fingerprint after signing</th><td><code>${esc(r.hash_after)}</code></td></tr></table>`).join('<br>') || '<p>Nothing signed yet.</p>'}</body>`);
});


// Cover letter wording for one house: see the standard text, change it, or add a section
app.get('/api/deals/:id/cover-text', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  const fsbo = isFsbo(d);
  ok(res, { fsbo, standard: cover.defaults(d, fsbo), current: cover.wording(d, fsbo) });
});
app.put('/api/deals/:id/cover-text', express.json({ limit: '30kb' }), (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  if (req.body?.reset) { db.prepare("UPDATE deals SET cover_json='' WHERE id=?").run(d.id); log(d.id, 'Cover letter set back to the standard wording'); return ok(res); }
  const std = cover.defaults(d, isFsbo(d)), b = req.body || {};
  const keep = (k, max) => { const t = str(b[k], max); return t && t !== std[k] ? t : ''; };
  const bullets = String(b.bullets || '').split('\n').map(x => x.replace(/^[-•*\s]+/, '').trim()).filter(Boolean).slice(0, 8);
  const custom = { opening: keep('opening', 1500), closing: keep('closing', 1500), extra: str(b.extra, 2500),
    bullets: bullets.join('\n') === std.bullets.join('\n') ? [] : bullets };
  db.prepare('UPDATE deals SET cover_json=? WHERE id=?').run(JSON.stringify(custom), d.id);
  log(d.id, 'Cover letter wording changed');
  ok(res);
});

// Preview the cover letter before sending
app.get('/api/deals/:id/cover.pdf', async (req, res) => {
  const d = getDeal(req.params.id); if (!d) return res.sendStatus(404);
  const buf = await cover.build(d, { fsbo: isFsbo(d), signaturePng: dataUrlPng(getSetting('signature_png')) });
  res.type('application/pdf').set('Content-Disposition', `inline; filename="Cover Letter - ${d.address.replace(/"/g, '')}.pdf"`).send(buf);
});

// ---------- signing links for the other side ----------
app.post('/api/deals/:id/sign-links', (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  if (!d.contract_signed) return bad(res, 'Sign the contract yourself first.');
  const links = signLinks(d, req);
  if (!links.length) return bad(res, 'Nothing to sign online. Build and sign the papers first.');
  log(d.id, 'Made link' + (links.length > 1 ? 's' : '') + ' for the ' + links.map(l => l.party).join(' and '));
  ok(res, { links, fsbo: isFsbo(d) });
});
app.post('/api/sign-requests/:id/void', (req, res) => {
  const r = db.prepare('SELECT * FROM sign_requests WHERE id=?').get(req.params.id); if (!r) return bad(res, 'Not found', 404);
  if (r.status !== 'pending') return bad(res, 'Only an open link can be cancelled.');
  db.prepare("UPDATE sign_requests SET status='void' WHERE id=?").run(r.id); log(r.deal_id, `Cancelled the ${r.party} signing link`); ok(res);
});

// ---------- residency radius check ----------
app.post('/api/deals/:id/residency-check', async (req, res) => {
  const d = getDeal(req.params.id); if (!d) return bad(res, 'Not found', 404);
  try {
    const r = await residency.check({ address: `${d.address}, ${d.city || 'Jacksonville'}, FL ${d.zip || ''}`, lat: d.lat, lng: d.lng });
    db.prepare('UPDATE deals SET residency=?, residency_note=?, lat=?, lng=? WHERE id=?').run(r.result, r.note, r.lat, r.lng, d.id);
    log(d.id, `Radius check: ${r.result}${r.nearestFeet != null ? ` (nearest ${r.nearestFeet.toLocaleString('en-US')} ft)` : ''}`);
    ok(res, { result: r.result, nearestFeet: r.nearestFeet, places: r.places, note: r.note });
  } catch (e) { bad(res, e.message, 502); }
});

// ---------- rentals for SO housing ----------
app.get('/api/rentals', (req, res) => {
  const show = str(req.query.show) || 'good';
  const where = show === 'all' ? "status!='Hidden'" : show === 'hidden' ? "status='Hidden'" : show === 'saved' ? "status IN ('Saved','Contacted')"
    : "status!='Hidden' AND residency IN ('Clear','1,000 ft OK only')";
  const s = calc.settings();
  ok(res, {
    rentals: db.prepare(`SELECT * FROM rentals WHERE ${where} ORDER BY CASE residency WHEN 'Clear' THEN 0 WHEN '1,000 ft OK only' THEN 1 WHEN 'Not checked' THEN 2 ELSE 3 END, rent`).all(),
    counts: db.prepare("SELECT residency, COUNT(*) n FROM rentals WHERE status!='Hidden' GROUP BY residency").all(),
    checking: rentals.isChecking(), hasKey: !!config.rentcast.apiKey,
    settings: { max: s.rental_max_rent, beds: s.rental_min_beds, city: s.rental_city }
  });
});
app.post('/api/rentals/search', async (req, res) => {
  try { ok(res, await rentals.search()); } catch (e) { bad(res, e.message, 502); }
});
app.patch('/api/rentals/:id', express.json(), (req, res) => {
  const x = db.prepare('SELECT * FROM rentals WHERE id=?').get(req.params.id); if (!x) return bad(res, 'Not found', 404);
  const status = ['New', 'Saved', 'Contacted', 'Hidden'].includes(req.body?.status) ? req.body.status : x.status;
  const notes = req.body?.notes != null ? str(req.body.notes, 2000) : x.notes;
  db.prepare('UPDATE rentals SET status=?, notes=? WHERE id=?').run(status, notes, x.id);
  ok(res);
});
app.post('/api/rentals/:id/recheck', (req, res) => {
  db.prepare("UPDATE rentals SET residency='Not checked' WHERE id=?").run(req.params.id); rentals.checkPending(); ok(res);
});

app.post('/api/test-email', express.json({ limit: '5kb' }), async (req, res) => {
  const want = String((req.body && req.body.to) || '').trim();
  if (want && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(want)) return bad(res, 'That email address does not look right');
  const to = want || config.admin.email;
  const r = await email.send({ dealId: null, kind: 'test', to,
    subject: 'Test from your Free Property Review back office',
    body: `This is a test email from the back office.\n\nIf you are reading this, offers to listing agents will go out from ${config.email.from}, and agents' replies will come to ${config.email.replyTo}.\n\nWilliam Wallace\nDalton Wade Realty` });
  if (!r.ok) return bad(res, r.error);
  ok(res, { mode: r.mode, to, id: r.providerId || '' });
});
app.post('/api/run-followups', async (req, res) => ok(res, { sent: await jobs.runFollowups() }));

app.use((err, req, res, next) => { console.error(err); bad(res, 'Something went wrong.', 500); });

// Ready-made co-broker agreement (William's own wording) so it works on day one.
(async () => {
  // AS IS contract from the forms folder (William's copy from dotloop), boxes preset
  const asis = path.join(__dirname, '..', 'forms', 'AS IS Residential Contract for Sale And Purchase (ASIS-7x).pdf');
  if (!db.prepare("SELECT 1 FROM templates WHERE kind='contract'").get() && fs.existsSync(asis)) {
    const st = crypto.randomBytes(16).toString('hex');
    fs.copyFileSync(asis, path.join(FILES, st));
    db.prepare("INSERT INTO templates (kind, filename, stored_name, pages, fields) VALUES ('contract', ?, ?, ?, ?)").run(path.basename(asis), st, await sign.pageCount(asis), JSON.stringify(presets.asis7x()));
  }
  for (const t of db.prepare('SELECT * FROM templates').all()) {
    const f = JSON.parse(t.fields);
    if (!f.length || f.some(x => String(x.source).startsWith('counterparty_'))) continue;
    const add = t.kind === 'contract' && t.pages === 13 && /ASIS-7/i.test(t.filename) ? presets.asisCounterparty()
      : t.kind === 'cobroker' && t.filename === 'Compensation Agreement Between Brokers.pdf' ? presets.cobCounterparty() : null;
    if (add) db.prepare('UPDATE templates SET fields=? WHERE id=?').run(JSON.stringify(f.concat(add)), t.id);
  }
  if (db.prepare("SELECT 1 FROM templates WHERE kind='cobroker'").get()) return;
  const stored = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(FILES, stored), await presets.cobrokerPdf());
  db.prepare("INSERT INTO templates (kind, filename, stored_name, pages, fields) VALUES ('cobroker', 'Compensation Agreement Between Brokers.pdf', ?, 1, ?)").run(stored, JSON.stringify(presets.cobrokerFields()));
})().catch(e => console.error('co-broker template', e));

jobs.start();
site.cacheImages().catch(() => {});
require('./voice-demo').makeMissing();
setTimeout(() => rentals.checkPending(), 5000);
// One-time: Resend reported this address as not found (Nov 30) before tracking existed.
try {
  const bad = db.prepare("SELECT id, deal_id FROM emails WHERE kind='offer' AND lower(to_email)='luv195@gmail.com' AND (status IS NULL OR status IN ('','sent'))").all();
  for (const e of bad) {
    db.prepare("UPDATE emails SET status='bounced', status_at=datetime('now'), status_note='Recipient not found (address does not exist)' WHERE id=?").run(e.id);
    db.prepare("UPDATE deals SET status='Email bounced', followup1_sent=1, followup2_sent=1 WHERE id=? AND status IN ('Offer sent','Following up')").run(e.deal_id);
  }
} catch (err) { console.error('bounce fix', err.message); }

app.listen(config.port, () => console.log(`Free Property Review back office on ${config.appUrl} (email ${email.mode()})`));
