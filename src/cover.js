// One-page cover letter that goes first in every offer.
// Two versions: to the listing agent, or to a for-sale-by-owner seller.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const config = require('./config');
const calc = require('./calc');
const sign = require('./sign');

const W = 612, H = 792, M = 60;
const INK = rgb(0.11, 0.15, 0.2), MUTED = rgb(0.38, 0.43, 0.48), ACCENT = rgb(0.12, 0.30, 0.23), LINE = rgb(0.85, 0.87, 0.89);

function wrap(font, text, size, width) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(t, size) <= width || !line) line = t; else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

// The standard wording. William can change any part per house (saved in deals.cover_json).
function defaults(d, fsbo) {
  const v = sign.values(d);
  return fsbo ? {
    opening: `Thank you for considering my offer on ${v.full_address}. I buy homes as-is, so you won't need to make any repairs, clean out, or pay for inspections. My offer is attached on the official Florida AS IS Residential Contract, along with my proof of funds.`,
    bullets: ['Sell as-is. No repairs, no cleaning, no showings.', 'Funding is lined up through Cogo Capital. No bank approval holding things up.', 'No agent commissions to pay on your side.', 'You pick the closing date that works for you.'],
    closing: `To accept, sign online with the link in my email (it takes about two minutes), or call me with any questions. If the price doesn't work for you, I'm happy to talk about what would.`,
    extra: ''
  } : {
    opening: `Please find attached my offer on ${v.full_address} (${d.mls && !/fsbo/i.test(d.mls) ? 'MLS # ' + d.mls : 'your listing'}), on the Florida AS IS Residential Contract, along with my Cogo Capital proof of funds. I'd appreciate you presenting it to your seller.`,
    bullets: ['Fully funded through Cogo Capital (proof of funds attached).', 'As-is purchase: no repair requests from the buyer.', "Simple terms and a fast, flexible closing on the seller's timeline.", 'Online signing: your seller can review and sign from their phone.'],
    closing: `Your seller can review and sign online with the link in my email, or you can use the attached PDFs. If the price doesn't work, I'm glad to hear a counteroffer.`,
    extra: ''
  };
}
function wording(d, fsbo) {
  const base = defaults(d, fsbo);
  let custom = {};
  try { custom = JSON.parse(d.cover_json || '{}') || {}; } catch { custom = {}; }
  const pick = k => (typeof custom[k] === 'string' && custom[k].trim()) ? custom[k].trim() : base[k];
  return {
    opening: pick('opening'), closing: pick('closing'), extra: typeof custom.extra === 'string' ? custom.extra.trim() : '',
    bullets: Array.isArray(custom.bullets) && custom.bullets.some(b => String(b).trim()) ? custom.bullets.map(b => String(b).trim()).filter(Boolean) : base.bullets,
    edited: Object.keys(custom).some(k => custom[k] && String(custom[k]).trim())
  };
}

async function build(d, { fsbo, signaturePng }) {
  const v = sign.values(d), e = calc.evaluate(d), s = calc.settings();
  const words = wording(d, fsbo);
  const pdf = await PDFDocument.create();
  let page = pdf.addPage([W, H]);
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = H - M;
  const text = (t, x, size = 11, font = reg, color = INK) => page.drawText(String(t), { x, y, size, font, color });
  const ensure = need => { if (y - need < 44) { page = pdf.addPage([W, H]); y = H - M; } };
  const para = (t, size = 11, gap = 6) => { for (const l of wrap(reg, t, size, W - 2 * M)) { ensure(size * 1.5); text(l, M, size); y -= size * 1.45; } y -= gap; };

  // Header
  text(config.signer.buyer, M, 18, bold, ACCENT); y -= 18;
  text(fsbo ? 'Offer to buy your home' : 'Offer cover letter', M, 11, reg, MUTED);
  const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
  page.drawText(today, { x: W - M - reg.widthOfTextAtSize(today, 11), y, size: 11, font: reg, color: MUTED });
  y -= 14; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.2, color: ACCENT }); y -= 26;

  // Greeting and opening
  const owner = d.seller_name && !/owner/i.test(d.seller_name) ? d.seller_name.split(/[ ,]/)[0] : '';
  const agent = (d.agent_name || '').split(' ')[0];
  text(fsbo ? `Dear ${owner || 'Homeowner'},` : `Dear ${agent || 'Listing Agent'},`, M); y -= 22;
  para(words.opening);

  // Offer at a glance (box)
  const rows = [
    ['Purchase price', calc.money(e.price)],
    ['Buyer', `${config.signer.buyer} and/or assigns`],
    ['Earnest money deposit', `$${v.deposit} to ${v.escrow_agent}, within 3 days`],
    ['Funding', 'Cogo Capital, proof of funds attached'],
    ['Condition', 'As-is: seller makes no repairs'],
    ['Inspection period', '10 days'],
    ['Closing', `${v.closing_date.replace(/^or before /, 'On or before ')}, or on the seller's timeline`],
    ['Offer good until', v.acceptance_date]
  ];
  const boxTop = y + 4, rowH = 17;
  page.drawRectangle({ x: M, y: boxTop - 22 - rows.length * rowH - 8, width: W - 2 * M, height: 22 + rows.length * rowH + 12, color: rgb(0.96, 0.97, 0.96), borderColor: LINE, borderWidth: 1 });
  y -= 12; text('The offer at a glance', M + 14, 12, bold, ACCENT); y -= 22;
  for (const [k, val] of rows) { text(k, M + 14, 10.5, reg, MUTED); text(val, M + 170, 10.5, bold); y -= rowH; }
  y -= 18;

  // Why it's a strong offer
  text(fsbo ? 'Why sell to me' : 'Why this offer is strong', M, 12, bold, ACCENT); y -= 18;
  const bullets = words.bullets;
  for (const b of bullets) { ensure(32); page.drawCircle({ x: M + 4, y: y + 3.5, size: 2, color: ACCENT }); for (const [i, l] of wrap(reg, b, 11, W - 2 * M - 16).entries()) { text(l, M + 14, 11); y -= 15; } y -= 2; }
  y -= 8;

  // Added information (optional)
  if (words.extra) { ensure(40); text('Additional information', M, 12, bold, ACCENT); y -= 18; para(words.extra); y -= 2; }
  // Next step + disclosure
  para(words.closing);
  para(fsbo
    ? `Disclosure: I'm a licensed Florida real estate sales associate with ${config.signer.brokerage}, buying for my own company. I don't represent you in this sale, and you're welcome to have an agent or attorney review the offer.`
    : `Disclosure: I'm a licensed Florida real estate sales associate with ${config.signer.brokerage}, a principal of the buyer, buying for my own account.`, 9.5, 10);

  // Signature block
  ensure(104); text('Sincerely,', M); y -= 6;
  if (signaturePng) {
    try { const img = await pdf.embedPng(signaturePng); const h = 34, w = Math.min(170, img.width * h / img.height); page.drawImage(img, { x: M, y: y - h, width: w, height: h }); } catch { /* signature optional */ }
  }
  y -= 40;
  const block = fsbo
    ? [['William Wallace', bold], [`Phone: ${s.letter_phone}`, reg], [`Email: ${s.letter_email}`, reg], [s.letter_fsbo_site, reg]]
    : [['William Wallace', bold], [config.signer.brokerage, reg], [s.letter_agent_site, reg]];
  for (const [l, f] of block) { text(l, M, 11, f, f === bold ? INK : MUTED); y -= 14; }

  return Buffer.from(await pdf.save());
}

module.exports = { build, defaults, wording };
