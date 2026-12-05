// Seller-lead CRM: leads, every conversation (chat, text, call, email, notes), appointments,
// tasks, automatic follow-ups and website visit tracking.
const crypto = require('crypto');
const config = require('./config');
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first TEXT DEFAULT '', last TEXT DEFAULT '', email TEXT DEFAULT '', phone TEXT DEFAULT '',
  address TEXT DEFAULT '', city TEXT DEFAULT '', state TEXT DEFAULT 'FL', zip TEXT DEFAULT '',
  problem TEXT DEFAULT '', answers TEXT DEFAULT '{}', matches TEXT DEFAULT '',
  stage TEXT DEFAULT 'New', origin TEXT DEFAULT '',          -- how they first reached us: Website form | Chat | Call | Text | Guide | Manual
  source TEXT DEFAULT '', medium TEXT DEFAULT '', campaign TEXT DEFAULT '', referrer TEXT DEFAULT '', landing TEXT DEFAULT '',
  consent_sms INTEGER DEFAULT 0, dnc INTEGER DEFAULT 0, ai_paused INTEGER DEFAULT 0,
  token TEXT, notes TEXT DEFAULT '', summary TEXT DEFAULT '', deal_id INTEGER,
  value_est TEXT DEFAULT '', mortgage_est TEXT DEFAULT '', timeline TEXT DEFAULT '', goal TEXT DEFAULT '', condition TEXT DEFAULT '', occupancy TEXT DEFAULT '',
  followup_step INTEGER DEFAULT 0, next_followup_at TEXT DEFAULT '',
  last_in_at TEXT DEFAULT '', last_out_at TEXT DEFAULT '', unread INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(email);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_token ON leads(token);

CREATE TABLE IF NOT EXISTS lead_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,          -- chat | sms | call | email | note | system
  direction TEXT NOT NULL,        -- in | out | internal
  who TEXT DEFAULT '',            -- lead | chad | william | system
  body TEXT NOT NULL,
  meta TEXT DEFAULT '{}',
  at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_msgs_lead ON lead_messages(lead_id, id);

CREATE TABLE IF NOT EXISTS chat_sessions (sid TEXT PRIMARY KEY, lead_id INTEGER, history TEXT DEFAULT '[]', page TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS calls (sid TEXT PRIMARY KEY, lead_id INTEGER, from_number TEXT, history TEXT DEFAULT '[]', status TEXT DEFAULT 'in-progress', transferred INTEGER DEFAULT 0, recording_url TEXT DEFAULT '', summary TEXT DEFAULT '', started_at TEXT DEFAULT (datetime('now')), ended_at TEXT);

CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE,
  starts_at TEXT NOT NULL, minutes INTEGER DEFAULT 30,
  kind TEXT DEFAULT 'Phone call', status TEXT DEFAULT 'Booked',   -- Booked | Done | No-show | Canceled
  notes TEXT DEFAULT '', booked_by TEXT DEFAULT '', reminder_sent INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS lead_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE, title TEXT NOT NULL, due_at TEXT DEFAULT '', done INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS pageviews (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT, source TEXT DEFAULT '', medium TEXT DEFAULT '', campaign TEXT DEFAULT '', referrer TEXT DEFAULT '', vid TEXT DEFAULT '', at TEXT DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_pv_at ON pageviews(at);
`);

// Chad's call-qualifying fields (added Dec 2026).
for (const [col, def] of [['score', "TEXT DEFAULT ''"], ['heard_from', "TEXT DEFAULT ''"], ['decision_makers', "TEXT DEFAULT ''"], ['topic', "TEXT DEFAULT ''"], ['resources_sent_at', "TEXT DEFAULT ''"], ['hot_called_at', "TEXT DEFAULT ''"]]) {
  if (!db.prepare('PRAGMA table_info(leads)').all().some(c => c.name === col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
const SCORES = ['Hot', 'Warm', 'Cold'];
// Website problem pages Chad can send people to (slug => short label).
const TOPICS = Object.fromEntries(require('./site/content/problems').map(p => [p.slug, p.label]));

const STAGES = ['New', 'Contacted', 'Talking', 'Appointment set', 'Property reviewed', 'Proposal / offer sent', 'Under contract', 'Listing signed', 'Closed', 'Nurture', 'Not interested', 'Do not contact'];
const OPEN_STAGES = ['New', 'Contacted', 'Talking'];
const TZ = 'America/New_York';

// ---------- settings ----------
const DEFAULTS = {
  aiChat: true, aiSms: true, aiVoice: true,
  williamCell: process.env.WILLIAM_CELL || '+18033619634',
  alertSms: true, alertEmail: true,
  transferCalls: true,
  days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00', slotMinutes: 30, minNoticeHours: 2, daysAhead: 7,
  voice: process.env.TWILIO_VOICE || 'Google.en-US-Chirp3-HD-Charon',
  greeting: "Hi, thanks for calling Free Property Review, this is Chad, William's A I assistant. This call is transcribed so William can follow up. So, what's going on with the house?",
  knowledge: '',
  speedToLead: true,
  smsReady: false, // turn on once the carriers approve the texting campaign
  sendResources: true, // after a call, send the matching website page + booking link
  callMeHot: true, callMeStart: '08:00', callMeEnd: '21:00', // Chad phones William about Hot leads in this window (every day)
  followups: true,
  followupSteps: [
    { day: 1, channel: 'sms', text: "Hi {first}, it's Chad with Free Property Review. Did you still want William to run the numbers on {address}? Just reply here, or pick a time to talk: {link} Reply STOP to opt out." },
    { day: 3, channel: 'email', subject: 'Your options for {address}', text: "Hi {first},\n\nThanks again for asking about {address}. Selling isn't your only option — depending on the house, your equity and your timeline, you may be able to sell as-is, get the repairs funded, partner on a renovation, list it on the MLS, or keep it.\n\nWilliam would be glad to walk you through the numbers on a free 15-minute call. Pick a time that works for you:\n{link}\n\nOr just reply to this email.\n\nWilliam Wallace\nFree Property Review · (904) 822-5506" },
    { day: 7, channel: 'sms', text: "Hi {first}, checking in from Free Property Review. Any questions about {address}? Happy to help, no pressure. Reply STOP to opt out." },
    { day: 14, channel: 'email', subject: 'Still here if you need us', text: "Hi {first},\n\nJust checking in. If anything has changed with {address} — repairs, tenants, payments, timing — we're here to help, and the review is still free.\n\nPick a time to talk: {link}\n\nWilliam Wallace\nFree Property Review · (904) 822-5506" },
    { day: 30, channel: 'sms', text: "Hi {first}, it's Free Property Review. Whenever you're ready to look at options for {address}, just text back. Reply STOP to opt out." }
  ]
};
const getRaw = k => db.prepare('SELECT value FROM app_settings WHERE key=?').get(k)?.value;
function settings() { try { return { ...DEFAULTS, ...JSON.parse(getRaw('crm_settings') || '{}') }; } catch { return { ...DEFAULTS }; } }
function saveSettings(patch) {
  const cur = settings(); const next = { ...cur };
  for (const k of Object.keys(DEFAULTS)) if (patch[k] !== undefined) next[k] = patch[k];
  db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run('crm_settings', JSON.stringify(next));
  return next;
}

// ---------- helpers ----------
const str = (v, max = 500) => (v == null ? '' : String(v).trim().slice(0, max));
function normPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  return d.length > 6 ? '+' + d : '';
}
const prettyPhone = p => { const d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p || ''; };
const nowIso = () => new Date().toISOString();
const sqlNow = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const getLead = id => db.prepare('SELECT * FROM leads WHERE id=?').get(id);
const leadName = l => [l.first, l.last].filter(Boolean).join(' ') || prettyPhone(l.phone) || l.email || 'Unknown caller';

function touch(id, fields = {}) {
  const keys = Object.keys(fields).filter(k => /^[a-z_]+$/.test(k));
  if (!keys.length) { db.prepare("UPDATE leads SET updated_at=datetime('now') WHERE id=?").run(id); return; }
  db.prepare(`UPDATE leads SET ${keys.map(k => `${k}=?`).join(', ')}, updated_at=datetime('now') WHERE id=?`).run(...keys.map(k => fields[k]), id);
}

function createLead(f) {
  const token = crypto.randomBytes(16).toString('hex');
  const r = db.prepare(`INSERT INTO leads (first,last,email,phone,address,city,state,zip,problem,answers,matches,origin,source,medium,campaign,referrer,landing,consent_sms,token,value_est,mortgage_est,timeline,goal,condition,occupancy)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    str(f.first, 60), str(f.last, 60), str(f.email, 120).toLowerCase(), normPhone(f.phone), str(f.address, 160), str(f.city, 60), str(f.state || 'FL', 2), str(f.zip, 10),
    str(f.problem, 80), JSON.stringify(f.answers || {}), str(f.matches, 600), str(f.origin, 30), str(f.source, 80), str(f.medium, 80), str(f.campaign, 120), str(f.referrer, 300), str(f.landing, 200),
    f.consent_sms ? 1 : 0, token, str(f.value_est, 40), str(f.mortgage_est, 40), str(f.timeline, 40), str(f.goal, 60), str(f.condition, 60), str(f.occupancy, 60));
  return getLead(r.lastInsertRowid);
}

// Finds the existing lead for this phone/email, or makes a new one.
function findOrCreate(f) {
  const phone = normPhone(f.phone), email = str(f.email, 120).toLowerCase();
  let l = (phone && db.prepare('SELECT * FROM leads WHERE phone=? ORDER BY id DESC').get(phone)) || (email && db.prepare('SELECT * FROM leads WHERE email=? ORDER BY id DESC').get(email));
  if (!l) return { lead: createLead(f), isNew: true };
  // fill blanks only; never overwrite what William typed
  const fill = {};
  for (const k of ['first', 'last', 'email', 'address', 'city', 'zip', 'problem', 'value_est', 'mortgage_est', 'timeline', 'goal', 'condition', 'occupancy', 'source', 'medium', 'campaign', 'referrer', 'landing']) if (!l[k] && f[k]) fill[k] = str(f[k], 160);
  if (phone && !l.phone) fill.phone = phone;
  if (f.consent_sms) fill.consent_sms = 1;
  if (f.answers) fill.answers = JSON.stringify(f.answers);
  if (f.matches) fill.matches = str(f.matches, 600);
  if (['Not interested', 'Nurture'].includes(l.stage)) fill.stage = 'New';
  touch(l.id, fill);
  return { lead: getLead(l.id), isNew: false };
}

function addMessage(leadId, channel, direction, who, body, meta = {}) {
  db.prepare('INSERT INTO lead_messages (lead_id, channel, direction, who, body, meta) VALUES (?,?,?,?,?,?)').run(leadId, channel, direction, who, String(body).slice(0, 8000), JSON.stringify(meta));
  if (!leadId) return;
  if (direction === 'in' && channel !== 'system') db.prepare("UPDATE leads SET last_in_at=?, unread=unread+1, updated_at=datetime('now') WHERE id=?").run(sqlNow(), leadId);
  else if (direction === 'in') db.prepare("UPDATE leads SET unread=unread+1, updated_at=datetime('now') WHERE id=?").run(leadId);
  if (direction === 'out') {
    db.prepare("UPDATE leads SET last_out_at=?, updated_at=datetime('now') WHERE id=?").run(sqlNow(), leadId);
    db.prepare("UPDATE leads SET stage='Contacted' WHERE id=? AND stage='New'").run(leadId);
  }
}
const sysNote = (leadId, text) => addMessage(leadId, 'system', 'internal', 'system', text);

// Update lead details that Chad picked up in a conversation (fills blanks only).
function applyExtracted(leadId, x = {}) {
  const l = getLead(leadId); if (!l || !x) return l;
  const map = { first: 'first', last: 'last', email: 'email', address: 'address', city: 'city', zip: 'zip', problem: 'problem', timeline: 'timeline', goal: 'goal', condition: 'condition', occupancy: 'occupancy', value: 'value_est', mortgage: 'mortgage_est' };
  const fill = {};
  for (const [k, col] of Object.entries(map)) if (x[k] && !l[col]) fill[col] = str(x[k], 160);
  if (x.phone && !l.phone && normPhone(x.phone)) fill.phone = normPhone(x.phone);
  if (x.heard_from && !l.heard_from) fill.heard_from = str(x.heard_from, 80);
  if (x.decision_makers && !l.decision_makers) fill.decision_makers = str(x.decision_makers, 160);
  if (Object.keys(fill).length) touch(leadId, fill);
  return getLead(leadId);
}

// Chad's latest read on the lead: Hot / Warm / Cold and the matching website page.
function applyScore(leadId, score, topic) {
  const l = getLead(leadId); if (!l) return;
  const fill = {};
  const sc = SCORES.find(x => x.toLowerCase() === String(score || '').toLowerCase());
  if (sc && sc !== l.score) fill.score = sc;
  if (topic && TOPICS[topic] && topic !== l.topic) fill.topic = topic;
  if (Object.keys(fill).length) { touch(leadId, fill); if (fill.score) sysNote(leadId, `Chad scored this lead ${fill.score}.`); }
  return fill.score || '';
}

// ---------- time + appointment slots (Eastern time) ----------
function tzParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(date).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
function easternToUtc(y, m, d, h, min) {
  let t = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 2; i++) { const p = tzParts(new Date(t)); const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min); t += Date.UTC(y, m - 1, d, h, min) - shown; }
  return new Date(t);
}
const fmtSlot = iso => new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtLong = iso => new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' Eastern';

function openSlots(limit = 6, from = new Date()) {
  const s = settings(), out = [];
  const taken = new Set(db.prepare("SELECT starts_at FROM appointments WHERE status='Booked' AND starts_at >= ?").all(new Date(Date.now() - 864e5).toISOString()).map(a => new Date(a.starts_at).getTime()));
  const earliest = from.getTime() + s.minNoticeHours * 36e5;
  const [sh, sm] = s.start.split(':').map(Number), [eh, em] = s.end.split(':').map(Number);
  const today = tzParts(from);
  for (let i = 0; i <= s.daysAhead && out.length < limit; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i, 12));
    const wd = day.getUTCDay();
    if (!s.days.includes(wd)) continue;
    for (let mins = sh * 60 + sm; mins + s.slotMinutes <= eh * 60 + em && out.length < limit; mins += s.slotMinutes) {
      const t = easternToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(mins / 60), mins % 60);
      if (t.getTime() < earliest || taken.has(t.getTime())) continue;
      out.push({ iso: t.toISOString(), label: fmtSlot(t) });
    }
  }
  return out;
}
function spreadSlots(n = 6) {
  const all = openSlots(60), perDay = {}, picked = [];
  for (const x of all) { const k = new Date(x.iso).toLocaleDateString('en-US', { timeZone: TZ }); if ((perDay[k] = (perDay[k] || 0) + 1) <= 2) picked.push(x); if (picked.length >= n) break; }
  return picked;
}

function book(leadId, iso, by = 'website', kind = 'Phone call') {
  const t = new Date(iso);
  if (isNaN(t)) return { ok: false, error: 'That time is not valid.' };
  const valid = openSlots(500).some(s => new Date(s.iso).getTime() === t.getTime());
  if (!valid && by !== 'william') return { ok: false, error: 'That time is no longer open. Please pick another.' };
  const r = db.prepare('INSERT INTO appointments (lead_id, starts_at, minutes, kind, booked_by) VALUES (?,?,?,?,?)').run(leadId, t.toISOString(), settings().slotMinutes, kind, by);
  db.prepare("UPDATE leads SET stage='Appointment set', next_followup_at='', updated_at=datetime('now') WHERE id=? AND stage IN ('New','Contacted','Talking','Nurture')").run(leadId);
  sysNote(leadId, `${kind} booked for ${fmtLong(t.toISOString())} (by ${by}).`);
  return { ok: true, id: r.lastInsertRowid, label: fmtLong(t.toISOString()), iso: t.toISOString() };
}

// Is it a reasonable hour to send an automated text? (9am–7:30pm Eastern; Florida limits calls/texts to 8am–8pm)
function okToText(date = new Date()) { const p = tzParts(date); const m = p.h * 60 + p.min; return m >= 9 * 60 && m <= 19 * 60 + 30; }
function textsLast24h(leadId) { return db.prepare("SELECT COUNT(*) n FROM lead_messages WHERE lead_id=? AND channel='sms' AND direction='out' AND who<>'william' AND at >= datetime('now','-1 day')").get(leadId).n; }

function fill(tpl, l) {
  return String(tpl).replace(/\{first\}/g, l.first || 'there').replace(/\{address\}/g, l.address || 'your property').replace(/\{link\}/g, `${config.siteUrl}/book/${l.token}`);
}

// Next automatic follow-up time for a lead, based on its step.
function scheduleFollowup(leadId) {
  const l = getLead(leadId), s = settings();
  const step = s.followupSteps[l.followup_step];
  if (!s.followups || !step || l.dnc || !OPEN_STAGES.includes(l.stage)) { touch(leadId, { next_followup_at: '' }); return; }
  const base = new Date(l.created_at.replace(' ', 'T') + 'Z').getTime();
  touch(leadId, { next_followup_at: new Date(base + step.day * 864e5).toISOString() });
}

function getLeadAppointment(leadId) {
  if (!leadId) return null;
  const a = db.prepare("SELECT starts_at FROM appointments WHERE lead_id=? AND status='Booked' AND starts_at >= ? ORDER BY starts_at LIMIT 1").get(leadId, new Date().toISOString());
  return a ? fmtLong(a.starts_at) : null;
}

// ---------- reporting ----------
function dashboard() {
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const sources = db.prepare(`SELECT COALESCE(NULLIF(source,''), CASE WHEN referrer<>'' THEN 'other website' ELSE origin END) src, COUNT(*) n,
    SUM(CASE WHEN stage IN ('Appointment set','Property reviewed','Proposal / offer sent','Under contract','Listing signed','Closed') THEN 1 ELSE 0 END) good
    FROM leads WHERE created_at >= datetime('now','-30 days') GROUP BY src ORDER BY n DESC`).all();
  const visits = db.prepare(`SELECT COALESCE(NULLIF(source,''), CASE WHEN referrer LIKE '%facebook%' THEN 'facebook' WHEN referrer LIKE '%tiktok%' THEN 'tiktok' WHEN referrer LIKE '%youtube%' THEN 'youtube' WHEN referrer LIKE '%instagram%' THEN 'instagram' WHEN referrer LIKE '%google%' THEN 'google' WHEN referrer<>'' THEN 'other website' ELSE 'direct' END) src,
    COUNT(*) views, COUNT(DISTINCT vid) people FROM pageviews WHERE at >= datetime('now','-30 days') GROUP BY src ORDER BY views DESC`).all();
  const pages = db.prepare(`SELECT path, COUNT(*) views FROM pageviews WHERE at >= datetime('now','-30 days') GROUP BY path ORDER BY views DESC LIMIT 8`).all();
  return {
    newLeads: q("SELECT COUNT(*) n FROM leads WHERE stage='New'").n,
    unread: q('SELECT COUNT(*) n FROM leads WHERE unread>0').n,
    week: q("SELECT COUNT(*) n FROM leads WHERE created_at >= datetime('now','-7 days')").n,
    month: q("SELECT COUNT(*) n FROM leads WHERE created_at >= datetime('now','-30 days')").n,
    visitors: q("SELECT COUNT(DISTINCT vid) n FROM pageviews WHERE at >= datetime('now','-30 days')").n,
    upcoming: db.prepare("SELECT a.*, l.first, l.last, l.phone, l.address FROM appointments a JOIN leads l ON l.id=a.lead_id WHERE a.status='Booked' AND a.starts_at >= ? ORDER BY a.starts_at LIMIT 8").all(new Date(Date.now() - 36e5).toISOString()),
    tasks: db.prepare("SELECT t.*, l.first, l.last FROM lead_tasks t LEFT JOIN leads l ON l.id=t.lead_id WHERE t.done=0 ORDER BY CASE WHEN t.due_at='' THEN 1 ELSE 0 END, t.due_at LIMIT 10").all(),
    sources, visits, pages
  };
}

module.exports = {
  STAGES, OPEN_STAGES, TZ, settings, saveSettings, normPhone, prettyPhone, getLead, leadName, touch, createLead, findOrCreate,
  addMessage, sysNote, applyExtracted, openSlots, spreadSlots, book, fmtSlot, fmtLong, tzParts, okToText, textsLast24h, fill, scheduleFollowup, dashboard, nowIso, getLeadAppointment, applyScore, SCORES, TOPICS
};
