// Lead capture + AI answering (website chat, texts, phone calls) + the back-office lead API.
const express = require('express');
const config = require('./config');
const { db } = require('./db');
const crm = require('./crm');
const ai = require('./ai');
const msg = require('./messaging');
const { GUIDE_EMAIL } = require('./site/content/data');

try { db.exec("ALTER TABLE chat_sessions ADD COLUMN facts TEXT DEFAULT '{}'"); } catch {}
db.exec("CREATE TABLE IF NOT EXISTS lead_queue (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))");

const ok = (res, data = {}) => res.json({ ok: true, ...data });
const bad = (res, m, code = 400) => res.status(code).json({ ok: false, error: m });
const str = (v, max = 500) => (v == null ? '' : String(v).trim().slice(0, max));
const json = express.json({ limit: '40kb' });
const form = express.urlencoded({ extended: false, limit: '40kb' });
const hits = new Map();
function limited(key, max, ms) { const now = Date.now(); const a = (hits.get(key) || []).filter(t => now - t < ms); a.push(now); hits.set(key, a); return a.length > max; }
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some(t => now - t < 36e5)) hits.delete(k); }, 6e5).unref();
const srcFields = s => { const t = (s && (s.first || s.last)) || {}; return { source: str(t.source, 80), medium: str(t.medium, 80), campaign: str(t.campaign, 120), referrer: str(t.ref, 300), landing: str(t.landing, 200) }; };

// Texts now if it's a decent hour, otherwise queues it for 9am.
async function textSoon(lead, body) {
  if (!lead.phone || lead.dnc) return;
  if (crm.okToText()) return msg.sendSms(lead.phone, body, { leadId: lead.id });
  db.prepare('INSERT INTO lead_queue (lead_id, body) VALUES (?,?)').run(lead.id, body);
  crm.sysNote(lead.id, 'First text queued until 9 AM (quiet hours).');
}

async function welcome(lead) {
  const s = crm.settings();
  if (lead.consent_sms && s.speedToLead && s.aiSms && lead.phone) {
    const r = await ai.respond({ channel: 'sms', lead, history: [], extra: `TASK: Write the FIRST text to ${lead.first || 'this person'}, who just submitted the website Property Review form for ${lead.address || 'their property'} (problem: ${lead.problem || 'not given'}). Say you're Chad with Free Property Review, that William got their review, and ask ONE helpful question to understand the situation better (or offer 2 call times). End with "Reply STOP to opt out." Do not book anything.` });
    await textSoon(lead, r.reply || `Hi ${lead.first || 'there'}, it's Chad with Free Property Review. William got your Property Review for ${lead.address || 'your property'}. What's the biggest thing you'd like solved? Reply STOP to opt out.`);
  }
  if (lead.email) {
    await msg.sendEmail(lead.email, 'We got your Free Property Review', `Hi ${lead.first || 'there'},\n\nThanks for requesting your Free Property Review${lead.address ? ` for ${lead.address}` : ''}. William Wallace will personally look over your answers and reach out.\n\nWant to talk sooner? Pick a time for a free 15-minute call:\n${config.siteUrl}/book/${lead.token}\n\nOr call or text (904) 822-5506.\n\nWilliam Wallace\nFree Property Review · Jacksonville, FL\n\nWilliam is a licensed Florida real estate sales associate with Dalton Wade Realty, and a local investor. Any purchase by Free Property Review is a principal investment, not a brokerage service.`, { leadId: lead.id });
  }
}

async function confirmBooking(lead, label) {
  if (lead.phone && lead.consent_sms) await msg.sendSms(lead.phone, `You're booked: a free call with William Wallace of Free Property Review on ${label}. He'll call you at this number. Need to change it? Just reply here.`, { leadId: lead.id });
  if (lead.email) await msg.sendEmail(lead.email, `Your call with William — ${label}`, `Hi ${lead.first || 'there'},\n\nYou're booked for a free call with William Wallace on ${label}. He'll call you at ${crm.prettyPhone(lead.phone) || 'the number you gave us'}.\n\nNeed to change the time? Reply to this email or text (904) 822-5506.\n\nFree Property Review · Jacksonville, FL`, { leadId: lead.id });
  await msg.notifyWilliam(`Call booked: ${crm.leadName(lead)}`, `${label}\n${lead.address || ''} ${lead.problem ? '· ' + lead.problem : ''}\n${crm.prettyPhone(lead.phone)}`, lead);
}

// After a call: send the website page that fits their situation + their booking link.
// Email now; text too once the carriers approve texting (settings.smsReady). Once per 24 hours per lead.
async function sendResources(lead) {
  const s = crm.settings();
  lead = crm.getLead(lead.id);
  if (!s.sendResources || !lead || lead.dnc) return;
  if (lead.resources_sent_at && Date.now() - new Date(lead.resources_sent_at).getTime() < 864e5) return;
  const label = crm.TOPICS[lead.topic] || '';
  const page = lead.topic && label ? `${config.siteUrl}/${lead.topic}` : config.siteUrl;
  const booking = `${config.siteUrl}/book/${lead.token}`;
  const first = lead.first || 'there';
  const booked = crm.getLeadAppointment(lead.id);
  const sent = [];
  if (lead.email) {
    await msg.sendEmail(lead.email, label ? `Your options: ${label}` : 'Your options for your property', `Hi ${first},\n\nThanks for calling Free Property Review. As promised, here's a page that walks through ${label ? `your situation (${label.toLowerCase()})` : 'your situation'} and the ways we can help, selling or not:\n${page}\n\nOn that page, the Property Problem Solver takes about a minute and shows which of our five options fit you.\n\n${booked ? `Your call with William is set for ${booked}.` : `When you're ready, pick a time for a free 15-minute call with William:\n${booking}`}\n\nOr call or text (904) 822-5506 any time.\n\nWilliam Wallace\nFree Property Review · Jacksonville, FL\n\nWilliam is a licensed Florida real estate sales associate with Dalton Wade Realty, and a local investor. Any purchase by Free Property Review is a principal investment, not a brokerage service.`, { leadId: lead.id });
    sent.push('email');
  }
  if (s.smsReady && lead.phone) {
    await textSoon(lead, `Hi ${first}, it's Chad with Free Property Review. Here's the page about ${label ? label.toLowerCase() : 'your options'}: ${page}${booked ? '' : ` Pick a time with William: ${booking}`} Reply STOP to opt out.`);
    sent.push('text');
  }
  if (sent.length) { crm.touch(lead.id, { resources_sent_at: new Date().toISOString() }); crm.sysNote(lead.id, `Sent ${label || 'website'} page${booked ? '' : ' + booking link'} by ${sent.join(' and ')}.`); }
  else crm.sysNote(lead.id, 'No email on file (and texting not on yet), so the follow-up page was not sent.');
}

// Hot lead: Chad phones William, reads the summary, and William can press 1 to be connected to the seller.
const HOOK_BASE = () => (config.production ? (process.env.TWILIO_HOOK_BASE || 'https://fpr-backoffice.onrender.com') : config.appUrl);
function inCallMeHours() {
  const s = crm.settings(); const p = crm.tzParts(new Date()); const m = p.h * 60 + p.min;
  const [a, b] = [s.callMeStart || '08:00', s.callMeEnd || '21:00'].map(t => t.split(':').map(Number));
  return m >= a[0] * 60 + a[1] && m < b[0] * 60 + b[1];
}
async function hotAlert(lead, why = '') {
  const s = crm.settings();
  lead = crm.getLead(lead.id);
  if (!s.callMeHot || !lead || lead.score !== 'Hot' || lead.dnc || !lead.phone) return;
  if (lead.hot_called_at && Date.now() - new Date(lead.hot_called_at).getTime() < 6 * 36e5) return; // once per 6 hours per lead
  if (!inCallMeHours()) { crm.sysNote(lead.id, 'Hot lead came in outside your call-me hours, so Chad emailed instead of calling you.'); return; }
  crm.touch(lead.id, { hot_called_at: new Date().toISOString() });
  const r = await msg.callWilliam(`${HOOK_BASE()}/api/twilio/hot-alert?lead=${lead.id}&t=${lead.token}`);
  crm.sysNote(lead.id, r.ok ? `Chad phoned you about this Hot lead${why ? ' (' + why + ')' : ''}.` : `Tried to phone you about this Hot lead but couldn't: ${r.error}`);
}

// Handles what Chad decided in any channel: save details, book, stop contact, alert William.
async function act(lead, out, channel) {
  if (!lead) return lead;
  lead = crm.applyExtracted(lead.id, out.lead);
  const nowHot = crm.applyScore(lead.id, out.score, out.topic) === 'Hot';
  if (out.stop_contact) { crm.touch(lead.id, { dnc: 1, stage: 'Do not contact', next_followup_at: '' }); crm.sysNote(lead.id, `Asked not to be contacted (${channel}).`); }
  if (out.book_slot && lead.phone) {
    const b = crm.book(lead.id, out.book_slot, `Chad (${channel})`);
    if (b.ok) { await confirmBooking(crm.getLead(lead.id), b.label); out.notify_william = false; }
  }
  if (out.note_for_william) crm.sysNote(lead.id, `Chad: ${out.note_for_william}`);
  if (nowHot && channel !== 'voice') hotAlert(lead, channel === 'sms' ? 'texting now' : 'chatting on the website now').catch(e => console.error('hotAlert', e));
  if (out.notify_william) await msg.notifyWilliam(`${channel === 'voice' ? 'Call' : channel === 'sms' ? 'Text' : 'Chat'}: ${crm.leadName(lead)}`, `${out.note_for_william || 'Needs a look.'}\n${lead.address || ''}`, lead);
  return crm.getLead(lead.id);
}

function publicRoutes(app) {
  require('./voice-demo').routes(app, form);
  // ---------- website visits ----------
  app.post('/api/public/pv', express.json({ limit: '4kb', type: '*/*' }), (req, res) => {
    if (limited('pv:' + req.ip, 120, 6e5)) return res.status(204).end();
    const b = req.body || {};
    if (/bot|crawl|spider|preview/i.test(req.get('user-agent') || '')) return res.status(204).end();
    db.prepare('INSERT INTO pageviews (path, source, medium, campaign, referrer, vid) VALUES (?,?,?,?,?,?)').run(str(b.path, 200), str(b.source, 80).toLowerCase(), str(b.medium, 80), str(b.campaign, 120), str(b.ref, 300), str(b.vid, 40));
    res.status(204).end();
  });
  app.post('/api/public/solver-step', json, (req, res) => ok(res));

  // ---------- Property Problem Solver submitted ----------
  app.post('/api/public/review', json, async (req, res) => {
    if (limited('review:' + req.ip, 8, 36e5)) return bad(res, 'Too many requests. Please call or text (904) 822-5506.', 429);
    const b = req.body || {};
    if (b.company) return ok(res, { token: 'x', slots: [] }); // bot trap
    if (!str(b.first)) return bad(res, 'Please enter your first name.');
    if (!crm.normPhone(b.phone)) return bad(res, 'Please enter a valid phone number.');
    if (!str(b.address)) return bad(res, 'Please enter the property address.');
    if (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(b.email))) return bad(res, 'Please check your email address.');
    const A = b.answers || {};
    const { lead, isNew } = crm.findOrCreate({
      first: b.first, last: b.last, email: b.email, phone: b.phone, address: b.address, city: b.city, state: b.state, zip: b.zip,
      problem: str(b.problemLabel, 80), answers: A, matches: (b.matches || []).join('; '), origin: 'Website form', consent_sms: !!b.consent,
      value_est: A.value, mortgage_est: A.mortgage, timeline: A.timeline, goal: A.goal, condition: A.condition, occupancy: A.occupancy, ...srcFields(b.src)
    });
    crm.addMessage(lead.id, 'system', 'in', 'lead', `Submitted the Property Problem Solver${b.page ? ` on ${b.page}` : ''}.\nProblem: ${b.problemLabel || '-'}\nGoal: ${A.goal || '-'}\nCondition: ${A.condition || '-'} · ${A.occupancy || '-'}\nRepairs: ${A.repairs || '-'}\nTimeline: ${A.timeline || '-'}\nValue: ${A.value || '-'} · Owed: ${A.mortgage || '-'}\nMatched: ${(b.matches || []).join(', ')}\nText consent: ${b.consent ? 'yes' : 'no'}`);
    if (isNew) crm.scheduleFollowup(lead.id);
    ok(res, { token: lead.token, slots: crm.spreadSlots(6) });
    // Score website-form leads from their timeline, and match their problem to its website page.
    const tl = String(A.timeline || '');
    const formScore = /^ASAP/i.test(tl) ? 'Hot' : /month/i.test(tl) ? 'Warm' : /no rush|exploring/i.test(tl) ? 'Cold' : '';
    const formTopic = Object.keys(crm.TOPICS).find(k => crm.TOPICS[k] === str(b.problemLabel, 80)) || '';
    crm.applyScore(lead.id, formScore, formTopic);
    const fresh = crm.getLead(lead.id);
    welcome(fresh).catch(e => console.error('welcome', e));
    if (fresh.score === 'Hot') hotAlert(fresh, 'just filled out the website form, needs it solved ASAP').catch(e => console.error('hotAlert', e));
    msg.notifyWilliam(`New Property Review: ${crm.leadName(fresh)}`, `${fresh.address}${fresh.city ? ', ' + fresh.city : ''}\n${b.problemLabel || ''} · ${A.timeline || ''}\n${crm.prettyPhone(fresh.phone)}${fresh.source ? '\nFrom: ' + fresh.source : ''}`, fresh).catch(() => {});
  });

  // ---------- booking a call ----------
  app.post('/api/public/book', json, async (req, res) => {
    if (limited('book:' + req.ip, 10, 36e5)) return bad(res, 'Too many requests.', 429);
    const l = db.prepare('SELECT * FROM leads WHERE token=?').get(str(req.body?.token, 64));
    if (!l) return bad(res, 'We could not find your review. Please call or text (904) 822-5506.', 404);
    const r = crm.book(l.id, str(req.body?.iso, 40), 'website');
    if (!r.ok) return bad(res, r.error, 409);
    ok(res, { label: r.label });
    confirmBooking(crm.getLead(l.id), r.label).catch(e => console.error('confirm', e));
  });

  // ---------- free guide ----------
  app.post('/api/public/guide', json, async (req, res) => {
    if (limited('guide:' + req.ip, 6, 36e5)) return bad(res, 'Too many requests.', 429);
    const b = req.body || {};
    if (b.company) return ok(res);
    const email = str(b.email, 120);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(res, 'Please enter a valid email address.');
    const { lead, isNew } = crm.findOrCreate({ first: b.first, email, origin: 'Guide', ...srcFields(b.src) });
    crm.addMessage(lead.id, 'system', 'in', 'lead', 'Asked for the free Property Solutions Guide.');
    const r = await msg.sendEmail(email, GUIDE_EMAIL.subject, GUIDE_EMAIL.body(str(b.first, 60)), { leadId: lead.id });
    if (isNew) crm.touch(lead.id, { stage: 'Nurture' });
    if (!r.ok && r.mode === 'live') return bad(res, 'We could not send the email right now. Please try again in a few minutes.', 502);
    ok(res);
  });

  // ---------- website chat with Chad ----------
  app.post('/api/public/chat', json, async (req, res) => {
    if (limited('chat:' + req.ip, 40, 36e5)) return bad(res, "You've sent a lot of messages. Please call or text (904) 822-5506.", 429);
    const sid = str(req.body?.sid, 60), text = str(req.body?.text, 800);
    if (!sid || !text) return bad(res, 'Please type a message.');
    let sess = db.prepare('SELECT * FROM chat_sessions WHERE sid=?').get(sid);
    if (!sess) { db.prepare('INSERT INTO chat_sessions (sid, page) VALUES (?,?)').run(sid, str(req.body?.page, 200)); sess = db.prepare('SELECT * FROM chat_sessions WHERE sid=?').get(sid); }
    const history = JSON.parse(sess.history || '[]');
    history.push({ role: 'user', content: text });
    let lead = sess.lead_id ? crm.getLead(sess.lead_id) : null;
    const s = crm.settings();
    let out;
    if (!s.aiChat || lead?.ai_paused) out = { reply: "Thanks! William will reply personally. What's the best phone number or email to reach you?", lead: {}, notify_william: true, note_for_william: 'New chat message (Chad is off).' };
    else out = await ai.respond({ channel: 'chat', lead, history });
    history.push({ role: 'assistant', content: out.reply });
    // Remember details across the chat, and make a lead once we have a way to reach them.
    const facts = JSON.parse(sess.facts || '{}');
    for (const [k, v] of Object.entries(out.lead || {})) if (v) facts[k] = v;
    const x = facts;
    if (!lead && (crm.normPhone(x.phone) || /@/.test(x.email || ''))) {
      lead = crm.findOrCreate({ ...x, value_est: x.value, mortgage_est: x.mortgage, origin: 'Chat', ...srcFields(req.body?.src) }).lead;
      for (const m of history.slice(0, -2)) crm.addMessage(lead.id, 'chat', m.role === 'user' ? 'in' : 'out', m.role === 'user' ? 'lead' : 'chad', m.content);
      crm.scheduleFollowup(lead.id);
      out.notify_william = true; out.note_for_william = out.note_for_william || 'New lead from the website chat.';
    }
    if (lead) {
      crm.addMessage(lead.id, 'chat', 'in', 'lead', text);
      crm.addMessage(lead.id, 'chat', 'out', 'chad', out.reply);
      if (out.notify_william && limited('chatnotify:' + sid, 1, 6e5)) out.notify_william = false;
      lead = await act(lead, out, 'chat');
    } else if (out.book_slot) out.reply += ' What phone number should William call?';
    db.prepare("UPDATE chat_sessions SET history=?, lead_id=?, facts=?, updated_at=datetime('now') WHERE sid=?").run(JSON.stringify(history.slice(-40)), lead?.id || null, JSON.stringify(facts), sid);
    ok(res, { reply: out.reply });
  });

  // ---------- Twilio: incoming texts ----------
  app.post('/api/twilio/sms', form, async (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    const from = crm.normPhone(req.body.From), body = str(req.body.Body, 1600);
    res.type('text/xml');
    if (!from) return res.send(msg.twiml(''));
    const { lead, isNew } = crm.findOrCreate({ phone: from, origin: 'Text' });
    crm.addMessage(lead.id, 'sms', 'in', 'lead', body || '(picture or empty message)');
    if (/^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout)\s*$/i.test(body)) {
      crm.touch(lead.id, { dnc: 1, stage: 'Do not contact', next_followup_at: '' }); crm.sysNote(lead.id, 'Texted STOP. Marked do not contact.');
      return res.send(msg.twiml('')); // Twilio sends the carrier opt-out confirmation
    }
    if (/^\s*(start|unstop|yes)\s*$/i.test(body) && lead.dnc) { crm.touch(lead.id, { dnc: 0, stage: 'New', consent_sms: 1 }); crm.sysNote(lead.id, 'Texted START. Opted back in.'); }
    if (/^\s*help\s*$/i.test(body)) {
      const t = 'Free Property Review, Jacksonville FL. Call or text (904) 822-5506 or visit freepropertyreview.com. Msg & data rates may apply. Reply STOP to opt out.';
      crm.addMessage(lead.id, 'sms', 'out', 'system', t); return res.send(msg.twiml(`<Message>${msg.esc(t)}</Message>`));
    }
    crm.touch(lead.id, { consent_sms: 1 }); // they texted us first
    const s = crm.settings();
    if (!s.aiSms || lead.ai_paused || lead.dnc) {
      res.send(msg.twiml(''));
      return msg.notifyWilliam(`Text from ${crm.leadName(lead)}`, body, lead).catch(() => {});
    }
    const history = db.prepare("SELECT direction, body FROM lead_messages WHERE lead_id=? AND channel IN ('sms','chat','call') AND direction IN ('in','out') ORDER BY id DESC LIMIT 24").all(lead.id).reverse()
      .map(m => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: m.body }));
    const out = await ai.respond({ channel: 'sms', lead, history });
    crm.addMessage(lead.id, 'sms', 'out', 'chad', out.reply);
    res.send(msg.twiml(`<Message>${msg.esc(out.reply)}</Message>`));
    if (isNew) { out.notify_william = true; out.note_for_william = out.note_for_william || 'New person texted the business line.'; crm.scheduleFollowup(lead.id); }
    act(lead, out, 'sms').catch(e => console.error('sms act', e));
  });

  // ---------- Twilio: phone calls answered by Chad ----------
  const gather = (text, base) => `<Gather input="speech" action="${base}/api/twilio/voice/turn" method="POST" speechTimeout="auto" speechModel="phone_call" enhanced="true" language="en-US" actionOnEmptyResult="true">${msg.say(text)}</Gather>`;
  const baseOf = req => `${req.protocol}://${req.get('host')}`;
  function dialWilliam(req, intro) {
    const s = crm.settings();
    return msg.twiml(`${msg.say(intro)}<Dial timeout="20" callerId="${msg.esc(req.body.From || config.twilio.from)}" action="${baseOf(req)}/api/twilio/voice/after-dial" method="POST"><Number>${msg.esc(crm.normPhone(s.williamCell))}</Number></Dial>`);
  }
  function inHours() { const s = crm.settings(); const p = crm.tzParts(new Date()); const m = p.h * 60 + p.min; const [a, b] = [s.start, s.end].map(t => t.split(':').map(Number)); return s.days.includes(p.wd) && m >= a[0] * 60 + a[1] && m < b[0] * 60 + b[1]; }

  app.post('/api/twilio/voice', form, async (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.type('text/xml');
    const from = crm.normPhone(req.body.From), sid = str(req.body.CallSid, 64);
    const s = crm.settings();
    const { lead } = from ? crm.findOrCreate({ phone: from, origin: 'Call' }) : { lead: null };
    db.prepare('INSERT OR IGNORE INTO calls (sid, lead_id, from_number) VALUES (?,?,?)').run(sid, lead?.id || null, from);
    if (!s.aiVoice) {
      if (s.williamCell) return res.send(dialWilliam(req, 'Thanks for calling Free Property Review. Connecting you now.'));
      return res.send(msg.twiml(`${msg.say('Thanks for calling Free Property Review. Please leave your name, number and property address after the tone.')}<Record maxLength="120" action="${baseOf(req)}/api/twilio/voice/voicemail" />`));
    }
    const disclose = /transcrib|record/i.test(s.greeting) ? '' : ' This call is transcribed so William can follow up.';
    const greet = lead?.first ? `Hi ${lead.first}, thanks for calling Free Property Review back, this is Chad, William's A I assistant. This call is transcribed so William can follow up. How can I help?` : `${s.greeting}${disclose}`;
    db.prepare('UPDATE calls SET history=? WHERE sid=?').run(JSON.stringify([{ role: 'assistant', content: greet }]), sid);
    res.send(msg.twiml(gather(greet, baseOf(req)) + `<Redirect method="POST">${baseOf(req)}/api/twilio/voice/turn</Redirect>`));
  });

  app.post('/api/twilio/voice/turn', form, async (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.type('text/xml');
    const sid = str(req.body.CallSid, 64), speech = str(req.body.SpeechResult, 1000);
    const call = db.prepare('SELECT * FROM calls WHERE sid=?').get(sid);
    if (!call) return res.send(msg.twiml(msg.say('Sorry, something went wrong. Please call back.') + '<Hangup/>'));
    const history = JSON.parse(call.history || '[]');
    if (!speech) {
      const silent = history.filter(h => h.role === 'user' && h.content === '(silence)').length;
      history.push({ role: 'user', content: '(silence)' });
      db.prepare('UPDATE calls SET history=? WHERE sid=?').run(JSON.stringify(history), sid);
      if (silent >= 1) return res.send(msg.twiml(msg.say("I didn't catch that. William will call you back at this number. Goodbye.") + '<Hangup/>'));
      return res.send(msg.twiml(gather('Are you still there? Tell me what is going on with your property.', baseOf(req)) + `<Redirect method="POST">${baseOf(req)}/api/twilio/voice/turn</Redirect>`));
    }
    history.push({ role: 'user', content: speech });
    let lead = call.lead_id ? crm.getLead(call.lead_id) : null;
    const out = await ai.respond({ channel: 'voice', lead, history: history.filter(h => h.content !== '(silence)') });
    history.push({ role: 'assistant', content: out.reply });
    db.prepare('UPDATE calls SET history=? WHERE sid=?').run(JSON.stringify(history), sid);
    if (lead) { out.notify_william = false; lead = await act(lead, out, 'voice'); } // the call summary alerts William at the end
    const s = crm.settings();
    if (out.transfer_to_william && s.transferCalls && s.williamCell && inHours()) {
      db.prepare('UPDATE calls SET transferred=1 WHERE sid=?').run(sid);
      return res.send(dialWilliam(req, out.reply || 'One moment, connecting you with William.'));
    }
    if (out.transfer_to_william) {
      out.reply = "William isn't available to pick up right now, but I'll make sure he calls you back at this number. Is there anything else you'd like me to pass along to him?";
      history[history.length - 1].content = out.reply;
      db.prepare('UPDATE calls SET history=? WHERE sid=?').run(JSON.stringify(history), sid);
      if (lead) crm.sysNote(lead.id, 'Caller asked for William outside call hours (or transfers are off). Call them back.');
    }
    if (out.end_call || out.stop_contact) return res.send(msg.twiml(msg.say(out.reply) + '<Hangup/>'));
    res.send(msg.twiml(gather(out.reply, baseOf(req)) + `<Redirect method="POST">${baseOf(req)}/api/twilio/voice/turn</Redirect>`));
  });

  app.post('/api/twilio/voice/after-dial', form, (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.type('text/xml');
    if (req.body.DialCallStatus === 'completed') return res.send(msg.twiml('<Hangup/>'));
    res.send(msg.twiml(msg.say("William can't pick up right now, but he'll call you back at this number soon. Thanks for calling Free Property Review.") + '<Hangup/>'));
  });

  app.post('/api/twilio/voice/voicemail', form, async (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    const call = db.prepare('SELECT * FROM calls WHERE sid=?').get(str(req.body.CallSid, 64));
    if (call?.lead_id) { db.prepare('UPDATE calls SET recording_url=? WHERE sid=?').run(str(req.body.RecordingUrl, 300), call.sid); crm.addMessage(call.lead_id, 'call', 'in', 'lead', `Voicemail: ${str(req.body.RecordingUrl, 300)}.mp3`); msg.notifyWilliam('New voicemail', `${crm.prettyPhone(call.from_number)}\n${req.body.RecordingUrl}.mp3`, crm.getLead(call.lead_id)).catch(() => {}); }
    res.type('text/xml').send(msg.twiml('<Hangup/>'));
  });

  // Chad's Hot-lead call to William.
  const alertLead = req => { const l = crm.getLead(Number(req.query.lead)); return l && l.token === String(req.query.t || '') ? l : null; };
  app.post('/api/twilio/hot-alert', form, (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.type('text/xml');
    const l = alertLead(req); if (!l) return res.send(msg.twiml('<Hangup/>'));
    const name = [l.first, l.last].filter(Boolean).join(' ') || 'a new seller';
    const appt = crm.getLeadAppointment(l.id);
    const text = `Hi William, it's Chad with a hot lead. ${name}${l.address ? ', about ' + l.address : ''}. ${l.summary ? l.summary.slice(0, 450) : (l.problem || '')} ${l.timeline ? 'Timeline: ' + l.timeline + '.' : ''} ${appt ? 'They booked a call for ' + appt + '.' : ''} Press 1 to call them now. Press 2 to hear this again.`;
    const q = `lead=${l.id}&amp;t=${l.token}`;
    res.send(msg.twiml(`<Pause length="1"/><Gather numDigits="1" timeout="8" action="${HOOK_BASE()}/api/twilio/hot-alert/press?${q}" method="POST">${msg.say(text)}</Gather>${msg.say("I'll email you the details. Goodbye.")}<Hangup/>`));
  });
  app.post('/api/twilio/hot-alert/press', form, (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.type('text/xml');
    const l = alertLead(req); if (!l) return res.send(msg.twiml('<Hangup/>'));
    const d = str(req.body.Digits, 2);
    if (d === '2') return res.send(msg.twiml(`<Redirect method="POST">${HOOK_BASE()}/api/twilio/hot-alert?lead=${l.id}&amp;t=${l.token}</Redirect>`));
    if (d === '1' && l.phone) {
      crm.sysNote(l.id, 'You called this lead back from Chad\'s Hot-lead alert.');
      crm.addMessage(l.id, 'call', 'out', 'william', 'William called back (from Chad\'s Hot-lead alert).');
      return res.send(msg.twiml(`${msg.say('Connecting you now.')}<Dial callerId="${msg.esc(config.twilio.from)}" timeout="30"><Number>${msg.esc(l.phone)}</Number></Dial>`));
    }
    res.send(msg.twiml(msg.say('Okay. The details are in your back office. Goodbye.') + '<Hangup/>'));
  });

  // Twilio calls this when a call ends (set it as the number's "call status changes" webhook).
  app.post('/api/twilio/voice/status', form, async (req, res) => {
    if (!msg.validTwilio(req)) return res.status(403).send('Forbidden');
    res.status(204).end();
    const call = db.prepare('SELECT * FROM calls WHERE sid=?').get(str(req.body.CallSid, 64));
    if (!call || call.status === 'completed' || req.body.CallStatus !== 'completed') return;
    db.prepare("UPDATE calls SET status='completed', ended_at=datetime('now') WHERE sid=?").run(call.sid);
    const history = JSON.parse(call.history || '[]').filter(h => h.content !== '(silence)');
    const said = history.filter(h => h.role === 'user').length;
    const transcript = history.map(h => `${h.role === 'user' ? 'Caller' : 'Chad'}: ${h.content}`).join('\n');
    if (!call.lead_id) return;
    const lead = crm.getLead(call.lead_id);
    const summary = said ? await ai.summarize(transcript) : '';
    db.prepare('UPDATE calls SET summary=? WHERE sid=?').run(summary, call.sid);
    crm.addMessage(lead.id, 'call', 'in', 'lead', `${said ? 'Call with Chad' : 'Missed / silent call'} (${req.body.CallDuration || '?'} sec)${call.transferred ? ' · transferred to William' : ''}${summary ? `\n\nSummary: ${summary}` : ''}\n\n${transcript}`);
    if (said && lead.stage === 'New') crm.touch(lead.id, { stage: 'Talking' });
    if (summary) crm.touch(lead.id, { summary });
    const fresh = crm.getLead(lead.id);
    if (!call.transferred) await msg.notifyWilliam(`Call${fresh.score ? ` (${fresh.score})` : ''}: ${crm.leadName(fresh)}`, `${summary || (said ? 'See transcript.' : 'Hung up without talking.')}\n${crm.prettyPhone(fresh.phone)}${fresh.heard_from ? `\nHeard about us: ${fresh.heard_from}` : ''}`, fresh);
    if (said) { crm.scheduleFollowup(lead.id); await sendResources(fresh).catch(e => console.error('sendResources', e)); }
    if (said && !call.transferred && fresh.score === 'Hot') await hotAlert(fresh, 'just called').catch(e => console.error('hotAlert', e));
  });
}

// ---------- back office API (signed-in only) ----------
function privateRoutes(app) {
  require('./voice-demo').privateRoutes(app, json);
  const LEAD_COLS = ['first', 'last', 'email', 'phone', 'address', 'city', 'state', 'zip', 'problem', 'stage', 'notes', 'value_est', 'mortgage_est', 'timeline', 'goal', 'condition', 'occupancy', 'source', 'dnc', 'ai_paused', 'consent_sms', 'score', 'heard_from', 'decision_makers', 'topic'];
  app.get('/api/crm/summary', (req, res) => ok(res, { ...crm.dashboard(), ai: ai.enabled(), sms: msg.smsMode(), email: config.resend.apiKey ? 'live' : 'simulated', siteUrl: config.siteUrl }));

  app.get('/api/leads', (req, res) => {
    const where = [], args = [];
    const v = str(req.query.view, 20);
    if (v === 'open') where.push("stage IN ('New','Contacted','Talking','Appointment set','Property reviewed','Proposal / offer sent')");
    if (v === 'unread') where.push('unread>0');
    if (req.query.stage) { where.push('stage=?'); args.push(str(req.query.stage, 40)); }
    if (req.query.score) { where.push('score=?'); args.push(str(req.query.score, 10)); }
    if (req.query.q) { where.push("(first||' '||last||' '||phone||' '||email||' '||address) LIKE ?"); args.push('%' + str(req.query.q, 60) + '%'); }
    const rows = db.prepare(`SELECT l.*, (SELECT body FROM lead_messages m WHERE m.lead_id=l.id AND m.direction IN ('in','out') ORDER BY id DESC LIMIT 1) last_msg FROM leads l ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.unread>0 DESC, l.updated_at DESC LIMIT 300`).all(...args);
    const counts = Object.fromEntries(db.prepare('SELECT stage, COUNT(*) n FROM leads GROUP BY stage').all().map(r => [r.stage, r.n]));
    ok(res, { leads: rows, counts, stages: crm.STAGES, scores: crm.SCORES, scoreCounts: Object.fromEntries(db.prepare("SELECT score, COUNT(*) n FROM leads WHERE score<>'' GROUP BY score").all().map(r => [r.score, r.n])), topics: crm.TOPICS });
  });

  app.get('/api/leads/:id', (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    db.prepare('UPDATE leads SET unread=0 WHERE id=?').run(l.id);
    ok(res, {
      lead: l, stages: crm.STAGES, scores: crm.SCORES, topics: crm.TOPICS,
      messages: db.prepare('SELECT * FROM lead_messages WHERE lead_id=? ORDER BY id').all(l.id),
      appointments: db.prepare('SELECT * FROM appointments WHERE lead_id=? ORDER BY starts_at DESC').all(l.id),
      tasks: db.prepare('SELECT * FROM lead_tasks WHERE lead_id=? ORDER BY done, due_at').all(l.id),
      slots: crm.openSlots(40), bookUrl: `${config.siteUrl}/book/${l.token}`
    });
  });

  app.post('/api/leads', json, (req, res) => {
    const b = req.body || {};
    if (!str(b.first) && !str(b.phone) && !str(b.address)) return bad(res, 'Add at least a name, phone or address.');
    const l = crm.createLead({ ...b, origin: str(b.origin) || 'Manual', consent_sms: !!b.consent_sms });
    crm.sysNote(l.id, 'Added by William.');
    ok(res, { id: l.id });
  });

  app.put('/api/leads/:id', json, (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    const b = req.body || {}, patch = {};
    for (const k of LEAD_COLS) if (b[k] !== undefined) patch[k] = ['dnc', 'ai_paused', 'consent_sms'].includes(k) ? (b[k] ? 1 : 0) : k === 'phone' ? crm.normPhone(b[k]) : str(b[k], k === 'notes' ? 5000 : 200);
    if (patch.stage && !crm.STAGES.includes(patch.stage)) return bad(res, 'Unknown stage');
    if (patch.stage === 'Do not contact') patch.dnc = 1;
    crm.touch(l.id, patch);
    if (patch.stage && patch.stage !== l.stage) { crm.sysNote(l.id, `Stage: ${l.stage} → ${patch.stage}`); if (!crm.OPEN_STAGES.includes(patch.stage)) crm.touch(l.id, { next_followup_at: '' }); }
    if (patch.ai_paused !== undefined && patch.ai_paused !== l.ai_paused) crm.sysNote(l.id, patch.ai_paused ? 'Chad paused for this lead — William is handling it.' : 'Chad turned back on for this lead.');
    ok(res, { lead: crm.getLead(l.id) });
  });

  app.delete('/api/leads/:id', (req, res) => { db.prepare('DELETE FROM leads WHERE id=?').run(req.params.id); ok(res); });

  app.post('/api/leads/:id/sms', json, async (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    const body = str(req.body?.body, 1500); if (!body) return bad(res, 'Type a message.');
    if (!l.phone) return bad(res, 'This lead has no phone number.');
    const r = await msg.sendSms(l.phone, body, { leadId: l.id, who: 'william' });
    if (!r.ok) return bad(res, r.error);
    ok(res, { mode: r.mode });
  });
  app.post('/api/leads/:id/email', json, async (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    const subject = str(req.body?.subject, 200) || 'Free Property Review', body = str(req.body?.body, 8000);
    if (!body) return bad(res, 'Type a message.');
    const r = await msg.sendEmail(l.email, subject, body, { leadId: l.id, who: 'william' });
    if (!r.ok) return bad(res, r.error);
    ok(res, { mode: r.mode });
  });
  app.post('/api/leads/:id/note', json, (req, res) => {
    const body = str(req.body?.body, 4000); if (!body) return bad(res, 'Type a note.');
    crm.addMessage(Number(req.params.id), 'note', 'internal', 'william', body); ok(res);
  });
  app.post('/api/leads/:id/draft', json, async (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    if (!ai.enabled()) return bad(res, 'Add ANTHROPIC_API_KEY on Render to turn on AI drafts.');
    const history = db.prepare("SELECT direction, body FROM lead_messages WHERE lead_id=? AND direction IN ('in','out') ORDER BY id DESC LIMIT 20").all(l.id).reverse().map(m => ({ role: m.direction === 'in' ? 'user' : 'assistant', content: m.body }));
    ok(res, { draft: await ai.draftReply(l, history, str(req.body?.channel, 10) === 'email' ? 'chat' : 'sms') });
  });
  app.post('/api/leads/:id/tasks', json, (req, res) => {
    const title = str(req.body?.title, 200); if (!title) return bad(res, 'Type the task.');
    db.prepare('INSERT INTO lead_tasks (lead_id, title, due_at) VALUES (?,?,?)').run(req.params.id, title, str(req.body?.due_at, 30)); ok(res);
  });
  app.put('/api/tasks/:id', json, (req, res) => { db.prepare('UPDATE lead_tasks SET done=? WHERE id=?').run(req.body?.done ? 1 : 0, req.params.id); ok(res); });
  app.post('/api/leads/:id/appointments', json, async (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    const r = crm.book(l.id, str(req.body?.iso, 40), 'william', str(req.body?.kind, 40) || 'Phone call');
    if (!r.ok) return bad(res, r.error);
    if (req.body?.confirm) await confirmBooking(crm.getLead(l.id), r.label);
    ok(res, r);
  });
  app.put('/api/appointments/:id', json, (req, res) => {
    const a = db.prepare('SELECT * FROM appointments WHERE id=?').get(req.params.id); if (!a) return bad(res, 'Not found', 404);
    const st = str(req.body?.status, 20);
    if (!['Booked', 'Done', 'No-show', 'Canceled'].includes(st)) return bad(res, 'Unknown status');
    db.prepare('UPDATE appointments SET status=? WHERE id=?').run(st, a.id);
    crm.sysNote(a.lead_id, `Appointment ${crm.fmtSlot(a.starts_at)} marked ${st}.`);
    if (st === 'Done') db.prepare("UPDATE leads SET stage='Property reviewed' WHERE id=? AND stage='Appointment set'").run(a.lead_id);
    ok(res);
  });
  app.get('/api/calendar', (req, res) => {
    const from = str(req.query.from, 30) || new Date(Date.now() - 7 * 864e5).toISOString();
    ok(res, { appointments: db.prepare("SELECT a.*, l.first, l.last, l.phone, l.address FROM appointments a JOIN leads l ON l.id=a.lead_id WHERE a.starts_at >= ? ORDER BY a.starts_at LIMIT 200").all(from) });
  });

  // Turn a seller lead into a house in the offer system.
  app.post('/api/leads/:id/to-deal', (req, res) => {
    const l = crm.getLead(req.params.id); if (!l) return bad(res, 'Not found', 404);
    if (l.deal_id && db.prepare('SELECT 1 FROM deals WHERE id=?').get(l.deal_id)) return ok(res, { dealId: l.deal_id });
    if (!l.address) return bad(res, 'Add the property address first.');
    const notes = `From seller lead #${l.id} (${crm.leadName(l)}, ${crm.prettyPhone(l.phone)}). ${l.problem || ''}. Value est: ${l.value_est || '-'}, owed: ${l.mortgage_est || '-'}. ${l.condition || ''} ${l.occupancy || ''}`.trim();
    const r = db.prepare("INSERT INTO deals (address, city, zip, notes, seller_name, fsbo, agent_name, agent_email, agent_phone) VALUES (?,?,?,?,?,1,?,?,?)").run(l.address, l.city || 'Jacksonville', l.zip || '', notes, crm.leadName(l), crm.leadName(l), l.email, crm.prettyPhone(l.phone));
    crm.touch(l.id, { deal_id: r.lastInsertRowid });
    crm.sysNote(l.id, `Added to the offer system as house #${r.lastInsertRowid}.`);
    ok(res, { dealId: r.lastInsertRowid });
  });

  app.get('/api/crm/settings', (req, res) => ok(res, { voices: require('./voice-demo').VOICES, settings: crm.settings(), ai: ai.enabled(), sms: msg.smsMode(), twilioNumber: config.twilio.from, webhookBase: `${req.protocol}://${req.get('host')}`, slots: crm.spreadSlots(6) }));
  app.post('/api/crm/settings', json, (req, res) => {
    const b = req.body || {};
    const p = {};
    for (const k of ['aiChat', 'aiSms', 'aiVoice', 'alertSms', 'alertEmail', 'transferCalls', 'speedToLead', 'followups', 'sendResources', 'smsReady', 'callMeHot']) if (b[k] !== undefined) p[k] = !!b[k];
    for (const k of ['greeting', 'knowledge']) if (b[k] !== undefined) p[k] = str(b[k], 4000);
    if (b.williamCell !== undefined) p.williamCell = crm.normPhone(b.williamCell);
    if (b.start && /^\d\d:\d\d$/.test(b.start)) p.start = b.start;
    if (b.end && /^\d\d:\d\d$/.test(b.end)) p.end = b.end;
    if (b.voice && require('./voice-demo').VOICES.some(x => x.id === b.voice)) p.voice = b.voice;
    for (const k of ['callMeStart', 'callMeEnd']) if (b[k] && /^\d\d:\d\d$/.test(b[k])) p[k] = b[k];
    if (Array.isArray(b.days)) p.days = b.days.map(Number).filter(d => d >= 0 && d <= 6);
    for (const k of ['slotMinutes', 'minNoticeHours', 'daysAhead']) if (b[k] !== undefined && Number(b[k]) > 0) p[k] = Math.min(240, Math.round(Number(b[k])));
    if (Array.isArray(b.followupSteps)) p.followupSteps = b.followupSteps.slice(0, 10).map(s => ({ day: Math.max(0, Math.min(365, Number(s.day) || 1)), channel: s.channel === 'email' ? 'email' : 'sms', subject: str(s.subject, 200), text: str(s.text, 2000) })).filter(s => s.text);
    ok(res, { settings: crm.saveSettings(p) });
  });
  // ---------- blog posts ----------
  const R = require('./site/render');
  app.get('/api/site/posts', (req, res) => {
    R.reloadPosts();
    const drafts = db.prepare('SELECT * FROM site_posts WHERE published=0').all();
    ok(res, { posts: [...R.posts(), ...drafts.map(d => ({ ...d, fromDb: true }))] });
  });
  app.post('/api/site/posts', json, (req, res) => {
    const b = req.body || {};
    const title = str(b.title, 200), body = str(b.body, 30000);
    if (!title || !body) return bad(res, 'Add a title and the article text.');
    const slug = (str(b.slug, 120) || title).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90);
    const words = body.split(/\s+/).length;
    db.prepare(`INSERT INTO site_posts (slug, title, category, date, read, desc, cta, body, published) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(slug) DO UPDATE SET title=excluded.title, category=excluded.category, date=excluded.date, read=excluded.read, desc=excluded.desc, cta=excluded.cta, body=excluded.body, published=excluded.published, updated_at=datetime('now')`)
      .run(slug, title, str(b.category, 60) || 'Options & Education', /^\d{4}-\d\d-\d\d$/.test(b.date || '') ? b.date : new Date().toISOString().slice(0, 10), Math.max(2, Math.round(words / 200)), str(b.desc, 300), str(b.cta, 300), body, b.published === false ? 0 : 1);
    R.reloadPosts();
    ok(res, { slug, url: `${config.siteUrl}/blog/${slug}` });
  });
  app.delete('/api/site/posts/:slug', (req, res) => { db.prepare('DELETE FROM site_posts WHERE slug=?').run(req.params.slug); R.reloadPosts(); ok(res); });

  // Lets William try Chad from the back office without it being saved as a lead.
  app.post('/api/crm/test-chad', json, async (req, res) => {
    const history = (Array.isArray(req.body?.history) ? req.body.history : []).slice(-20).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: str(m.content, 800) }));
    const channel = ['voice', 'sms', 'chat'].includes(req.body?.channel) ? req.body.channel : 'chat';
    const out = await ai.respond({ channel, lead: null, history, extra: '(This is William testing you. Do not actually book.)' });
    ok(res, { reply: out.reply, ai: ai.enabled(), error: out.error || null, details: { score: out.score, topic: out.topic, lead: out.lead, book_slot: out.book_slot, transfer: out.transfer_to_william, notify: out.notify_william, note: out.note_for_william } });
  });
}

// ---------- background jobs: queued first texts, follow-ups, reminders ----------
async function runLeadJobs(now = new Date()) {
  let sent = 0;
  if (crm.okToText(now)) {
    for (const q of db.prepare('SELECT q.*, l.phone, l.dnc FROM lead_queue q JOIN leads l ON l.id=q.lead_id').all()) {
      db.prepare('DELETE FROM lead_queue WHERE id=?').run(q.id);
      if (!q.dnc && q.phone) { await msg.sendSms(q.phone, q.body, { leadId: q.lead_id }); sent++; }
    }
  }
  const s = crm.settings();
  if (s.followups) {
    const due = db.prepare("SELECT * FROM leads WHERE next_followup_at<>'' AND next_followup_at<=? AND dnc=0 AND stage IN ('New','Contacted','Talking')").all(now.toISOString());
    for (const l of due) {
      const step = s.followupSteps[l.followup_step];
      if (!step) { crm.touch(l.id, { next_followup_at: '' }); continue; }
      // They're talking to us — don't nag. Try again in 3 days.
      const lastIn = l.last_in_at ? new Date(l.last_in_at.replace(' ', 'T') + 'Z').getTime() : 0;
      if (lastIn && now.getTime() - lastIn < 3 * 864e5) { crm.touch(l.id, { next_followup_at: new Date(lastIn + 3 * 864e5).toISOString() }); continue; }
      if (step.channel === 'sms') {
        if (!l.phone || !l.consent_sms) { crm.touch(l.id, { followup_step: l.followup_step + 1 }); crm.scheduleFollowup(l.id); continue; }
        if (!crm.okToText(now) || crm.textsLast24h(l.id) >= 3) continue;
        await msg.sendSms(l.phone, crm.fill(step.text, l), { leadId: l.id });
      } else if (l.email) {
        await msg.sendEmail(l.email, crm.fill(step.subject || 'Free Property Review', l), crm.fill(step.text, l), { leadId: l.id });
      }
      sent++;
      crm.touch(l.id, { followup_step: l.followup_step + 1 });
      crm.scheduleFollowup(l.id);
    }
  }
  // Reminders: lead 2 hours before (if they agreed to texts), William 20 minutes before.
  const soon = db.prepare("SELECT a.*, l.phone, l.first, l.last, l.address, l.consent_sms, l.dnc, l.problem FROM appointments a JOIN leads l ON l.id=a.lead_id WHERE a.status='Booked' AND a.starts_at > ? AND a.starts_at <= ? AND a.reminder_sent < 2").all(now.toISOString(), new Date(now.getTime() + 2 * 36e5).toISOString());
  for (const a of soon) {
    const mins = (new Date(a.starts_at) - now) / 6e4;
    if (a.reminder_sent === 0) {
      if (a.phone && a.consent_sms && !a.dnc) await msg.sendSms(a.phone, `Reminder: William Wallace from Free Property Review will call you at ${crm.fmtSlot(a.starts_at).split(', ').pop()} today. Need to move it? Just reply here.`, { leadId: a.lead_id });
      db.prepare('UPDATE appointments SET reminder_sent=1 WHERE id=?').run(a.id);
    }
    if (mins <= 20) {
      const l = crm.getLead(a.lead_id);
      await msg.notifyWilliam(`Call in ${Math.max(1, Math.round(mins))} min: ${crm.leadName(l)}`, `${crm.prettyPhone(l.phone)}\n${l.address || ''}\n${l.problem || ''}`, l);
      db.prepare('UPDATE appointments SET reminder_sent=2 WHERE id=?').run(a.id);
    }
  }
  return sent;
}

module.exports = { publicRoutes, privateRoutes, runLeadJobs };
