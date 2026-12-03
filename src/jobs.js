// Follow-up emails: day 3 and day 10 after the offer, weekdays 9am-5pm Eastern.
// They stop automatically once the deal moves to Countered, Under contract, Closed or Dead.
const cron = require('node-cron');
const path = require('path');
const config = require('./config');
const { db } = require('./db');
const { send, followupEmail } = require('./email');
const { evaluate } = require('./calc');

async function runFollowups(now = new Date()) {
  const due = db.prepare(`SELECT * FROM deals WHERE status IN ('Offer sent','Following up')
    AND ((followup1_sent=0 AND followup1_at<>'' AND followup1_at<=?) OR (followup2_sent=0 AND followup2_at<>'' AND followup2_at<=?))`).all(now.toISOString(), now.toISOString());
  let sent = 0;
  for (const d of due) {
    const n = !d.followup1_sent && d.followup1_at <= now.toISOString() ? 1 : 2;
    const price = evaluate(d).price;
    const { subject, body } = followupEmail(d, n, price);
    const r = await send({ dealId: d.id, kind: `follow-up ${n}`, to: d.agent_email, subject, body });
    if (r.ok) {
      db.prepare(`UPDATE deals SET followup${n}_sent=1, status='Following up', updated_at=datetime('now') WHERE id=?`).run(d.id);
      sent++;
    }
  }
  return sent;
}

function start() {
  // Seller leads: queued first texts, automatic follow-ups and appointment reminders, every 5 minutes.
  const { runLeadJobs } = require('./leads');
  cron.schedule('*/5 * * * *', () => runLeadJobs().catch(e => console.error('lead jobs', e)), { timezone: 'America/New_York' });
  // every hour on the hour, Monday-Friday, 9:00-17:00 Eastern
  cron.schedule('0 9-17 * * 1-5', () => runFollowups().catch(e => console.error('follow-ups', e)), { timezone: 'America/New_York' });
}

module.exports = { start, runFollowups };
