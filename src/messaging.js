// Texts and calls through Twilio, lead emails through Resend, and alerts to William.
// Without Twilio keys, texts are simulated (saved in the lead's history, nothing sent).
const crypto = require('crypto');
const config = require('./config');
const crm = require('./crm');

const smsMode = () => (config.twilio.sid && config.twilio.token && config.twilio.from ? 'live' : 'simulated');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

async function twilioApi(pathname, params) {
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilio.sid}${pathname}`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${config.twilio.sid}:${config.twilio.token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(), signal: AbortSignal.timeout(15000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `Twilio error ${r.status}`);
  return j;
}

// Sends a text. leadId=null for texts to William himself.
async function sendSms(to, body, { leadId = null, who = 'chad', force = false } = {}) {
  to = crm.normPhone(to);
  if (!to) return { ok: false, error: 'No phone number' };
  if (leadId && !force) {
    const l = crm.getLead(leadId);
    if (l?.dnc) return { ok: false, error: 'This person asked not to be contacted.' };
  }
  let error = '', sid = '';
  if (smsMode() === 'live') {
    try { sid = (await twilioApi('/Messages.json', { To: to, From: config.twilio.from, Body: body })).sid; } catch (e) { error = e.message; }
  }
  if (leadId) crm.addMessage(leadId, 'sms', 'out', who, body, { sid, mode: smsMode(), error });
  return { ok: !error, error, mode: smsMode() };
}

async function sendEmail(to, subject, body, { leadId = null, who = 'chad' } = {}) {
  if (!to) return { ok: false, error: 'No email address' };
  let error = '', id = '';
  const live = !!config.resend.apiKey;
  if (live) {
    try {
      const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1b2533">${body.split(/\n{2,}/).map(p => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
      const r = await fetch(`${config.resend.base}/emails`, { method: 'POST', headers: { Authorization: `Bearer ${config.resend.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: config.leadEmail.from, to: [to], reply_to: config.leadEmail.replyTo, subject, text: body, html }), signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) error = j.message || `Resend error ${r.status}`; else id = j.id || '';
    } catch (e) { error = e.message; }
  }
  if (leadId) crm.addMessage(leadId, 'email', 'out', who, `Subject: ${subject}\n\n${body}`, { id, mode: live ? 'live' : 'simulated', error, to });
  return { ok: !error, error, mode: live ? 'live' : 'simulated' };
}

// Alert William by text and email.
async function notifyWilliam(title, text, lead) {
  const s = crm.settings();
  const office = config.appUrl.includes('localhost') && config.production ? 'https://fpr-backoffice.onrender.com' : config.appUrl;
  const link = lead ? `${office}/#/lead/${lead.id}` : office;
  const out = [];
  if (s.alertSms && s.williamCell) out.push(sendSms(s.williamCell, `FPR: ${title}\n${text}`.slice(0, 600) + `\n${link}`, { force: true }));
  if (s.alertEmail) out.push(sendEmail(config.admin.email, `FPR: ${title}`, `${text}\n\nOpen in the back office:\n${link}`));
  if (lead) crm.sysNote(lead.id, `William alerted: ${title}`);
  await Promise.allSettled(out);
}

// Twilio signs every webhook. We check it so nobody can fake a call or text.
function validTwilio(req) {
  const where = `${req.method} ${req.originalUrl.split('?')[0]}`;
  if (!config.twilio.token) {
    if (config.production) console.error(`Twilio ${where}: rejected, TWILIO_AUTH_TOKEN is not set`);
    return !config.production; // allow local testing without keys
  }
  const sig = req.get('X-Twilio-Signature') || '';
  const params = req.body || {};
  const tail = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], '');
  // Twilio signs the exact URL set in the console; behind proxies the host/scheme we see can differ, so try the likely ones.
  const hosts = new Set([`${req.protocol}://${req.get('host')}`, `https://${req.get('host')}`, 'https://fpr-backoffice.onrender.com', config.appUrl]);
  const ok = sig && [...hosts].some(h => {
    const want = crypto.createHmac('sha1', config.twilio.token).update(Buffer.from(h + req.originalUrl + tail, 'utf-8')).digest('base64');
    return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  });
  console.log(`Twilio ${where}: ${ok ? 'ok' : `REJECTED (bad signature; host=${req.get('host')}, proto=${req.protocol}, has_sig=${!!sig})`}`);
  return ok;
}

const twiml = inner => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
const say = text => `<Say voice="${esc(crm.settings().voice || config.twilio.voice)}">${esc(text)}</Say>`;

// Phones William (used for Hot-lead alerts). url = TwiML Twilio fetches when he answers.
async function callWilliam(url) {
  const cell = crm.normPhone(crm.settings().williamCell);
  if (!cell) return { ok: false, error: 'No cell number set' };
  if (smsMode() !== 'live') return { ok: false, error: 'Twilio not set up', mode: 'simulated' };
  try { const c = await twilioApi('/Calls.json', { To: cell, From: config.twilio.from, Url: url, Method: 'POST', Timeout: '25' }); return { ok: true, sid: c.sid }; }
  catch (e) { return { ok: false, error: e.message }; }
}

module.exports = { callWilliam, smsMode, sendSms, sendEmail, notifyWilliam, validTwilio, twiml, say, esc };
