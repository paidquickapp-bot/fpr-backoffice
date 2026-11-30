// Offer papers: fill the saved PDF templates for a house, then stamp William's signature.
// Box positions are saved once per template as fractions of the page (0–1, top-left origin).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const config = require('./config');
const calc = require('./calc');

const SOURCES = {
  buyer: 'Buyer (company)', seller: 'Seller name',
  address: 'Street address', city: 'City', zip: 'ZIP', county: 'County', full_address: 'Full address (street, city, FL, ZIP)',
  parcel: 'Parcel / tax ID', mls: 'MLS #', price: 'Purchase price', deposit: 'Deposit', escrow_agent: 'Escrow / title agent',
  closing_date: 'Closing date', acceptance_date: 'Offer expires (3 business days)',
  listing_agent: 'Listing agent', listing_office: 'Listing brokerage', listing_agent_email: 'Listing agent email', listing_agent_phone: 'Listing agent phone',
  buyer_agent: 'Your name', buyer_brokerage: 'Your brokerage', buyer_license: 'Your license #', buyer_phone: 'Your phone', buyer_email: 'Your email',
  legal_desc: 'Legal description', loan_amount: 'Loan amount (price minus deposit)', balance_close: 'Balance to close (0.00)', listing_agent_line: 'Listing agent + phone',
  cobroker_fee: 'Co-broker fee', additional_terms: 'Additional terms', today: "Today's date", custom: 'Fixed text (type it)',
  signature: 'Your signature', initials: 'Your initials', sign_date: 'Date signed',
  counterparty_signature: 'Seller / listing broker signature', counterparty_initials: 'Seller initials', counterparty_sign_date: 'Seller / broker date signed'
};
const SIGN_TYPES = ['signature', 'initials', 'sign_date', 'counterparty_signature', 'counterparty_initials', 'counterparty_sign_date'];

const usDate = d => d.toLocaleDateString('en-US', { timeZone: 'America/New_York' });
function addBusinessDays(from, n) { const d = new Date(from); let left = n; while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) left--; } return d; }

const num2 = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDate = d => d.toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
function values(d) {
  const s = calc.settings(), e = calc.evaluate(d, s);
  const deposit = Number(String(s.deposit).replace(/[^\d.]/g, '')) || 0;
  // For sale by owner: no listing agent or broker on the contract
  const fsbo = !!d.fsbo || /owner|fsbo|by owner/i.test(`${d.agent_name || ''} ${d.agent_office || ''} ${d.mls || ''}`);
  const arvFloor = Number(String(d.arv_contingency || '').replace(/[^\d.]/g, '')) || d.arv || 0;
  return {
    buyer: `${config.signer.buyer} and/or assigns`, seller: d.seller_name || 'Owner(s) of Record',
    legal_desc: d.legal_desc || (d.parcel ? `LOT/BLOCK PER ${(d.county || s.county).toUpperCase()} RE# ${d.parcel}` : ''),
    loan_amount: num2(Math.max(0, e.price - deposit)), balance_close: '0.00',
    listing_agent_line: fsbo ? '' : [d.agent_name, d.agent_phone].filter(Boolean).join(' '),
    address: d.address, city: d.city || 'Jacksonville', zip: d.zip || '', county: d.county || s.county,
    full_address: `${d.address}, ${d.city || 'Jacksonville'}, FL ${d.zip || ''}`.trim(),
    parcel: d.parcel || '', mls: d.mls || '', price: num2(e.price),
    deposit: s.deposit, escrow_agent: s.escrow_agent,
    closing_date: 'or before ' + longDate(new Date(Date.now() + s.closing_days * 864e5)),
    acceptance_date: usDate(addBusinessDays(new Date(), 3)) + ' at 5:00 PM',
    listing_agent: fsbo ? '' : d.agent_name || '', listing_office: fsbo ? '' : d.agent_office || '', listing_agent_email: d.agent_email || '', listing_agent_phone: d.agent_phone || '',
    buyer_agent: config.signer.name, buyer_brokerage: config.signer.brokerage, buyer_license: s.license_no, buyer_phone: config.signer.phone, buyer_email: config.email.replyTo,
    cobroker_fee: d.cobroker_fee || s.cobroker_fee, additional_terms: String(s.additional_terms).replace(/\{ARV\}/g, calc.money(arvFloor)), today: usDate(new Date())
  };
}

function wrap(font, text, size, width, indent = 0) {
  const lines = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + w : w;
      const room = width - (lines.length === 0 ? indent : 0);
      if (font.widthOfTextAtSize(t, size) <= room || !line) line = t; else { lines.push(line); line = w; }
    }
    lines.push(line);
  }
  return lines;
}

function drawText(page, font, text, box, sizeHint, indent = 0, lineGap = 0) {
  if (!text) return;
  const { width: W, height: H } = page.getSize();
  const x = box.x * W, w = box.w * W, h = box.h * H, top = H - box.y * H;
  let size = Math.min(sizeHint || 10, Math.max(6, h * 0.8));
  const step = sz => Math.max(sz * 1.1, lineGap);
  let lines = wrap(font, text, size, w, indent);
  while (size > 5 && (lines.length * step(size) > h + size * 0.3 || lines.some((l, i) => font.widthOfTextAtSize(l, size) > w - (i ? 0 : indent)))) { size -= 0.5; lines = wrap(font, text, size, w, indent); }
  lines.forEach((l, i) => page.drawText(l, { x: x + 1 + (i ? 0 : indent), y: top - step(size) * i - size * 0.9, size, font, color: rgb(0.05, 0.1, 0.35) }));
}

// Write on a ruled block: first line after a printed label, then one line per rule.
// f.ruled = { first: [x, baseline], x, baseline, step, rows, right } in PDF points from the top-left.
function drawRuled(page, font, text, f) {
  const H = page.getSize().height, r = f.ruled;
  let size = f.size || 9, lines;
  for (; size >= 6; size -= 0.5) {
    lines = wrap(font, text, size, r.right - r.x, r.first[0] - r.x);
    if (lines.length <= r.rows + 1) break;
  }
  lines.forEach((l, i) => {
    const x = i ? r.x : r.first[0], base = i ? r.baseline + r.step * (i - 1) : r.first[1];
    page.drawText(l, { x, y: H - base, size, font, color: rgb(0.05, 0.1, 0.35) });
  });
}

async function drawImage(pdf, page, pngBuf, box) {
  const img = await pdf.embedPng(pngBuf);
  const { width: W, height: H } = page.getSize();
  const bw = box.w * W, bh = box.h * H;
  const scale = Math.min(bw / img.width, bh / img.height);
  const w = img.width * scale, h = img.height * scale;
  page.drawImage(img, { x: box.x * W, y: H - box.y * H - bh + (bh - h) / 2, width: w, height: h });
}

// Fill everything except the signature boxes.
async function fill(templatePath, fields, d) {
  const pdf = await PDFDocument.load(fs.readFileSync(templatePath), { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const v = values(d), pages = pdf.getPages();
  for (const f of fields) {
    if (SIGN_TYPES.includes(f.source) || !pages[f.page]) continue;
    const text = f.source === 'custom' ? f.text : v[f.source];
    if (f.source === 'additional_terms' && f.ruled) { drawRuled(pages[f.page], font, text, f); continue; }
    drawText(pages[f.page], font, text, f, f.size);
  }
  return Buffer.from(await pdf.save());
}

// Stamp signature, initials and date onto a filled document.
async function stamp(filledPath, fields, sigPng, initPng) {
  const pdf = await PDFDocument.load(fs.readFileSync(filledPath), { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  let placed = 0;
  for (const f of fields) {
    const p = pages[f.page]; if (!p) continue;
    if (f.source === 'signature') { await drawImage(pdf, p, sigPng, f); placed++; }
    else if (f.source === 'initials') { await drawImage(pdf, p, initPng || sigPng, f); placed++; }
    else if (f.source === 'sign_date') drawText(p, font, usDate(new Date()), f, f.size);
  }
  return { buf: Buffer.from(await pdf.save()), placed };
}

// The other side signs: seller (contract) or listing broker (co-broker agreement).
async function stampParty(filePath, fields, sigPng, initPng) {
  const pdf = await PDFDocument.load(fs.readFileSync(filePath), { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  let placed = 0;
  for (const f of fields) {
    const p = pages[f.page]; if (!p) continue;
    if (f.source === 'counterparty_signature') { await drawImage(pdf, p, sigPng, f); placed++; }
    else if (f.source === 'counterparty_initials') await drawImage(pdf, p, initPng || sigPng, f);
    else if (f.source === 'counterparty_sign_date') drawText(p, font, usDate(new Date()), f, f.size);
  }
  return { buf: Buffer.from(await pdf.save()), placed };
}

async function pageCount(file) { return (await PDFDocument.load(fs.readFileSync(file), { ignoreEncryption: true })).getPageCount(); }
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

module.exports = { SOURCES, SIGN_TYPES, values, fill, stamp, stampParty, pageCount, sha256 };
