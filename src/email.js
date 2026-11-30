// Email through Resend. Without RESEND_API_KEY every send is simulated (recorded, nothing sent).
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { db, log } = require('./db');

const mode = () => (config.resend.apiKey ? 'live' : 'simulated');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const first = name => (String(name || '').trim().split(/\s+/)[0] || 'there').replace(/^\w/, c => c.toUpperCase()).replace(/^(\w)(\w*)$/, (m, a, b) => a + b.toLowerCase());
const money = n => '$' + Math.round(n || 0).toLocaleString('en-US');

function signature() {
  return [config.signer.name, config.signer.buyer, config.signer.phone, config.email.replyTo].filter(Boolean).join('\n');
}

function offerEmail(deal, price, hasCobroker = false, links = [], fsbo = false) {
  if (fsbo) {
    const link = (links.find(l => l.party === 'seller') || {}).url;
    return { subject: `Offer to buy ${deal.address}`, body: `Hi${deal.seller_name && !/owner/i.test(deal.seller_name) ? ' ' + first(deal.seller_name) : ''},

Thank you for talking with me about ${deal.address}. Attached is my signed offer on the Florida AS IS contract, plus my Cogo Capital proof of funds.

- Price: ${money(price)}
- Funding: Cogo Capital (proof of funds attached), no bank loan
- As-is: you make no repairs
- Response: please reply within 3 business days
${link ? `
You can review and sign online here, no account needed:
${link}
` : ''}
I'm a licensed Florida real estate agent with ${config.signer.brokerage}, buying for my own company, and I don't represent you in this sale. If the price doesn't work, I'm happy to hear what would.

Thanks,
${signature()}` };
  }
  const subject = `Cash offer – ${deal.address}${deal.mls ? ` (MLS # ${deal.mls})` : ''}`;
  const body = `Hi ${first(deal.agent_name)},

Attached is my signed offer on ${deal.address} on the Florida AS IS contract, plus my Cogo Capital proof of funds. Please present it to your seller.${hasCobroker ? `

I've also attached a co-broker agreement for ${config.signer.brokerage}. Please have your broker sign it and send it back with the seller's answer.` : ''}${links.length ? `

To make it easy, everything can be done online, no account needed:${links.map(l => `
- ${l.party === 'seller' ? 'Review and sign the contract' : l.party === 'listing agent' ? 'Review the contract, then send it to your seller to sign' : 'Your broker signs the co-broker agreement'}: ${l.url}`).join('')}
Or use the attached PDFs the usual way.` : ''}

- Price: ${money(price)}
- Funding: Cogo Capital (proof of funds attached), no bank loan
- As-is: seller makes no repairs
- Response: please reply within 3 business days

I'm a licensed Florida real estate agent with ${config.signer.brokerage}, buying for my own company. If the price doesn't work, I'm happy to hear what would.

Thanks,
${signature()}`;
  return { subject, body };
}

function followupEmail(deal, n, price) {
  const subject = `Re: Cash offer – ${deal.address}`;
  const body = n === 1
    ? `Hi ${first(deal.agent_name)},

Following up on my offer of ${money(price)} for ${deal.address}. It's cash through Cogo Capital, as-is, and I can close on your seller's timeline.

Has your seller had a chance to look at it? If they have a number in mind, send it over.

Thanks,
${signature()}`
    : `Hi ${first(deal.agent_name)},

Checking in one more time on ${deal.address}. My offer still stands, and I'm flexible on the closing date. If the price is the issue, I'm open to a counter.

Thanks,
${signature()}`;
  return { subject, body };
}

function toHtml(text) {
  return text.split(/\n{2,}/).map(p => {
    const lines = p.split('\n');
    if (lines.every(l => l.trim().startsWith('- '))) return '<ul style="padding-left:20px;margin:0 0 14px">' + lines.map(l => `<li>${esc(l.trim().slice(2))}</li>`).join('') + '</ul>';
    return `<p style="margin:0 0 14px">${lines.map(esc).join('<br>')}</p>`;
  }).join('');
}

async function send({ dealId, kind, to, subject, body, attachments = [] }) {
  const m = mode();
  let providerId = '', error = '';
  if (!to) error = 'No agent email on file';
  else if (m === 'live') {
    try {
      const payload = {
        from: config.email.from, to: [to], reply_to: config.email.replyTo, subject,
        text: body, html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1b2733">${toHtml(body)}</div>`,
        attachments: attachments.map(a => ({ filename: a.filename, content: fs.readFileSync(a.path).toString('base64') }))
      };
      const r = await fetch(`${config.resend.base}/emails`, { method: 'POST', headers: { Authorization: `Bearer ${config.resend.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) error = j.message || `Resend error ${r.status}`; else providerId = j.id || '';
    } catch (e) { error = e.message; }
  }
  db.prepare('INSERT INTO emails (deal_id, kind, to_email, subject, body, mode, provider_id, error, status) VALUES (?,?,?,?,?,?,?,?,?)').run(dealId, kind, to || '', subject, body, m, providerId, error, error ? 'failed' : m === 'live' ? 'sent' : 'simulated');
  log(dealId, error ? `Email (${kind}) NOT sent: ${error}` : `Email (${kind}) ${m === 'live' ? 'sent' : 'simulated'} to ${to}${attachments.length ? ` with ${attachments.map(a => a.filename).join(', ')}` : ''}`);
  return { ok: !error, error, mode: m, providerId };
}

module.exports = { mode, send, offerEmail, followupEmail };
