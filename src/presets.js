// Ready-made box positions so William does not have to place them by hand.
// Florida Realtors/Florida Bar ASIS-7x (Rev. 2/26, 13 pages, letter size). Coordinates measured from the blank form.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const W = 612, H = 792;
const box = (page, x0, y0, x1, y1, source, extra = {}) => ({ page, x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H, source, text: '', size: 10, ...extra });

function asis7x() {
  const f = [
    box(0, 102, 89, 534, 102, 'seller'),
    box(0, 74, 101, 534, 113, 'buyer'),
    box(0, 199, 158, 575, 171, 'full_address'),
    box(0, 143, 170, 211, 182, 'county', { size: 9 }),
    box(0, 379, 170, 575, 182, 'parcel'),
    box(0, 262, 181, 575, 207, 'legal_desc', { size: 8 }),
    box(0, 299, 442, 308, 452, 'custom', { text: 'X' }),            // deposit option (ii): made within ___ days
    box(0, 404, 441, 430, 453, 'custom', { text: '3' }),
    box(0, 506, 544, 575, 557, 'loan_amount'),
    box(0, 506, 582, 575, 595, 'balance_close'),
    box(0, 92, 616, 221, 628, 'acceptance_date', { size: 9 }),
    box(1, 260, 400, 270, 410, 'custom', { text: 'X' }),            // 7. Buyer may assign and be released
    box(1, 74, 481, 84, 491, 'custom', { text: 'X' }),              // 8(b) financing contingency
    box(1, 288, 479, 325, 491, 'custom', { text: '21' }),           // loan approval period (days)
    box(1, 459, 491, 469, 501, 'custom', { text: 'X' }),            // other loan type
    box(1, 499, 490, 575, 502, 'custom', { text: 'Private lender', size: 8 }),
    box(4, 436, 536, 467, 549, 'custom', { text: '10' }),           // 12(a) inspection period (days)
    box(12, 342, 579, 575, 592, 'listing_agent_line'),
    box(12, 342, 608, 575, 621, 'listing_office'),
    box(0, 508, 400, 575, 413, 'price'),
    box(0, 508, 418, 575, 431, 'deposit'),
    box(0, 186, 474, 496, 487, 'escrow_agent'),
    box(1, 268, 53, 396, 66, 'closing_date'),
    box(11, 74, 64, 573, 270, 'additional_terms', { size: 9, ruled: { first: [184, 71.2], x: 74, baseline: 87.8, step: 11.52, rows: 15, right: 572 } }),
    box(12, 103, 360, 455, 383, 'signature'),
    box(12, 485, 369, 575, 382, 'sign_date'),
    box(12, 72, 579, 300, 592, 'buyer_agent'),
    box(12, 72, 608, 300, 621, 'buyer_brokerage')
  ];
  for (let p = 0; p < 12; p++) f.push(box(p, 124, 733, 157, 747, 'initials'));
  return f.concat(asisCounterparty());
}
// Seller's lines on the ASIS-7x: first "Seller:" row on page 13 and the Seller's Initials box on pages 1–12.
function asisCounterparty() {
  const f = [box(12, 103, 397, 455, 418, 'counterparty_signature'), box(12, 485, 404, 575, 417, 'counterparty_sign_date')];
  for (let p = 0; p < 12; p++) f.push(box(p, 485, 733, 526, 747, 'counterparty_initials'));
  return f;
}

// William's own co-broker agreement (same wording as the one used on 3013 Gilmore St), generated blank.
async function cobrokerPdf() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([W, H]);
  const reg = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.1), line = rgb(0.6, 0.6, 0.6);
  let y = 72;
  const t = (s, x, size = 11, font = reg) => page.drawText(s, { x, y: H - y, size, font, color: ink });
  const rule = (x0, x1, yy = y + 3) => page.drawLine({ start: { x: x0, y: H - yy }, end: { x: x1, y: H - yy }, thickness: 0.6, color: line });
  t('COMPENSATION AGREEMENT BETWEEN BROKERS', 150, 15, bold); y += 30;
  t('This Compensation Agreement ("Agreement") is entered into by and between:', 72); y += 30;
  t('Property:', 72, 11, bold); rule(140, 540); y += 28;
  t('Listing Broker:', 72, 11, bold); rule(170, 540); y += 28;
  t('Cooperating Broker:', 72, 11, bold); rule(195, 540); y += 20;
  t('Sales associate:', 90); rule(185, 400); t('License #', 405); rule(460, 540); y += 20;
  t('Email:', 90); rule(130, 330); t('Phone:', 340); rule(385, 540); y += 36;
  t('Terms of Compensation:', 72, 11, bold); y += 22;
  t('1. The Listing Broker agrees to compensate the Cooperating Broker a commission equal to', 72); y += 18;
  rule(88, 220); t('of the total purchase price of the above property.', 226); y += 22;
  for (const s of ["2. Said commission shall be paid at the time of closing directly from the seller's proceeds.",
    '3. This Agreement applies only to the transaction in which the buyer introduced by the',
    '    Cooperating Broker successfully closes on the above property.',
    '4. In the event the transaction does not close, no compensation shall be due.']) { t(s, 72); y += 20; }
  y += 16; t('Acknowledgment:', 72, 11, bold); y += 20; t('The undersigned agree to the terms of this Agreement.', 72); y += 44;
  t('Listing Broker:', 72, 11, bold); rule(170, 540); y += 34;
  t('Signature:', 72); rule(135, 380); t('Date:', 395); rule(430, 540); y += 50;
  t('Cooperating Broker:', 72, 11, bold); rule(195, 540); y += 34;
  t('Signature:', 72); rule(135, 380); t('Date:', 395); rule(430, 540);
  return Buffer.from(await pdf.save());
}
// Box positions on the generated co-broker agreement (y = baseline from top).
const cob = (x0, x1, base, source, extra) => box(0, x0, base - 11, x1, base + 2, source, extra);
function cobrokerFields() {
  return [
    cob(142, 540, 132, 'full_address'), cob(172, 540, 160, 'listing_office'),
    cob(197, 540, 188, 'buyer_brokerage'), cob(187, 400, 208, 'buyer_agent'), cob(462, 540, 208, 'buyer_license'),
    cob(132, 330, 228, 'buyer_email'), cob(387, 540, 228, 'buyer_phone'),
    cob(90, 220, 304, 'cobroker_fee'),
    cob(197, 540, 570, 'buyer_brokerage'),
    box(0, 137, 582, 380, 605, 'signature'), cob(432, 540, 604, 'sign_date')
  ].concat(cobCounterparty());
}
// Listing broker's signature line on the co-broker agreement.
function cobCounterparty() { return [box(0, 137, 498, 380, 521, 'counterparty_signature'), cob(432, 540, 520, 'counterparty_sign_date')]; }

module.exports = { asis7x, asisCounterparty, cobrokerPdf, cobrokerFields, cobCounterparty };
