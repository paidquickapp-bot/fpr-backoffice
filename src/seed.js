// First run: load the 10 houses from the Nov 29, 2026 realMLS pull (same data as the Offer Tracker).
const { db, log } = require('./db');
const D = require('../data/seed_deals.json');
const S = require('../data/seed_sent.json');
function seed() {
  if (db.prepare('SELECT COUNT(*) n FROM deals').get().n) return 0;
  const cols = Object.keys(D[0]);
  const ins = db.prepare(`INSERT INTO deals (${cols.join(',')}) VALUES (${cols.map(c => '@' + c).join(',')})`);
  db.transaction(() => {
    for (const d of D) { const r = ins.run(d); log(r.lastInsertRowid, 'Imported from realMLS search (Nov 29, 2026)'); }
    // The first two offers, sent from dotloop on Nov 25, 2026 and waiting on an answer
    for (const d of S) {
      const c = Object.keys(d);
      const r = db.prepare(`INSERT INTO deals (${c.join(',')}) VALUES (${c.map(k => '@' + k).join(',')})`).run(d);
      log(r.lastInsertRowid, 'Offer signed and sent from dotloop (Nov 25, 2026) with Cogo proof of funds. Waiting to hear back.');
    }
  })();
  return D.length + S.length;
}
module.exports = { seed };
