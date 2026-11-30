const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'files'), { recursive: true });
const db = new Database(path.join(config.dataDir, 'fpr-backoffice.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  city TEXT DEFAULT 'Jacksonville',
  zip TEXT DEFAULT '',
  mls TEXT DEFAULT '',
  parcel TEXT DEFAULT '',
  lat REAL, lng REAL,
  photo_url TEXT DEFAULT '',
  listing_url TEXT DEFAULT '',
  list_price INTEGER DEFAULT 0,
  arv INTEGER DEFAULT 0,
  sqft INTEGER DEFAULT 0,
  beds TEXT DEFAULT '', baths TEXT DEFAULT '', year_built TEXT DEFAULT '',
  repair_level TEXT DEFAULT 'Medium',          -- Light | Medium | Heavy
  dom INTEGER DEFAULT 0,
  agent_name TEXT DEFAULT '', agent_email TEXT DEFAULT '', agent_phone TEXT DEFAULT '', agent_office TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  use_for TEXT DEFAULT 'SO housing',           -- SO housing | Other use
  residency TEXT DEFAULT 'Not checked',        -- Not checked | Clear | 1,000 ft OK only | Too close
  residency_note TEXT DEFAULT '',
  residency_verified INTEGER DEFAULT 0,        -- William's second check (JSO / probation)
  comps_basis TEXT DEFAULT '',
  comp1 TEXT DEFAULT '', comp2 TEXT DEFAULT '', comp3 TEXT DEFAULT '', asis_comp TEXT DEFAULT '',
  comps_weak INTEGER DEFAULT 0,
  realtor_check TEXT DEFAULT 'Not checked',    -- Not checked | Active – matches | Price changed | Pending / sold
  realtor_checked_on TEXT DEFAULT '',
  status TEXT DEFAULT 'To review',
  agreed_price INTEGER,
  picked_week TEXT DEFAULT '',                 -- Monday (YYYY-MM-DD) of the week it was picked
  loop_url TEXT DEFAULT '',                    -- dotloop loop for this house
  contract_signed INTEGER DEFAULT 0,
  offer_sent_at TEXT DEFAULT '',
  followup1_at TEXT DEFAULT '', followup1_sent INTEGER DEFAULT 0,
  followup2_at TEXT DEFAULT '', followup2_sent INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_deals_mls ON deals(mls) WHERE mls <> '';

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                          -- contract | signed_contract | pof | other
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT DEFAULT 'application/pdf',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  kind TEXT, to_email TEXT, subject TEXT, body TEXT,
  mode TEXT, provider_id TEXT, error TEXT,
  at TEXT DEFAULT (datetime('now'))
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                          -- contract | cobroker
  filename TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  pages INTEGER DEFAULT 1,
  fields TEXT DEFAULT '[]',                    -- boxes placed once: [{page,x,y,w,h,source,text,size}]
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS signatures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  document_id INTEGER,
  signed_document_id INTEGER,
  doc_kind TEXT, signer TEXT, consent TEXT,
  hash_before TEXT, hash_after TEXT, ip TEXT, user_agent TEXT,
  at TEXT DEFAULT (datetime('now'))
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS rentals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT UNIQUE,
  address TEXT, city TEXT, zip TEXT, lat REAL, lng REAL,
  rent INTEGER, beds REAL, baths REAL, sqft INTEGER, property_type TEXT,
  listed_on TEXT, days_on_market INTEGER,
  contact_name TEXT DEFAULT '', contact_phone TEXT DEFAULT '', contact_email TEXT DEFAULT '', office TEXT DEFAULT '',
  residency TEXT DEFAULT 'Not checked', nearest_ft INTEGER, residency_note TEXT DEFAULT '', checked_at TEXT,
  status TEXT DEFAULT 'New',                 -- New | Saved | Contacted | Hidden
  notes TEXT DEFAULT '',
  seen_at TEXT DEFAULT (datetime('now')),
  created_at TEXT DEFAULT (datetime('now'))
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS sign_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT UNIQUE NOT NULL,
  deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL,             -- the paper William already signed
  doc_kind TEXT NOT NULL,                   -- contract | cobroker
  party TEXT NOT NULL,                      -- seller | listing broker
  email TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',            -- pending | signed | void
  expires_at TEXT NOT NULL,
  signer_name TEXT DEFAULT '', signed_at TEXT, signed_document_id INTEGER, ip TEXT, user_agent TEXT, viewed_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
`);
// Columns added after the first version
for (const [table, col, def] of [
  ['deals', 'seller_name', "TEXT DEFAULT ''"], ['deals', 'county', "TEXT DEFAULT ''"], ['deals', 'cobroker_fee', "TEXT DEFAULT ''"],
  ['deals', 'executed', 'INTEGER DEFAULT 0'], ['deals', 'in_dotloop', 'INTEGER DEFAULT 0'],
  ['deals', 'legal_desc', "TEXT DEFAULT ''"], ['deals', 'arv_contingency', "TEXT DEFAULT ''"],
  ['documents', 'template_id', 'INTEGER'],
  ['sign_requests', 'parent_id', 'INTEGER'], ['deals', 'fsbo', 'INTEGER DEFAULT 0'], ['deals', 'cover_json', "TEXT DEFAULT ''"], ['emails', 'status', "TEXT DEFAULT ''"], ['emails', 'status_at', 'TEXT'], ['emails', 'status_note', "TEXT DEFAULT ''"], ['sign_requests', 'signer_hint', "TEXT DEFAULT ''"]
]) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}

function log(dealId, text) {
  db.prepare('INSERT INTO activity (deal_id, text) VALUES (?, ?)').run(dealId, text);
}

module.exports = { db, log };
