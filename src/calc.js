// Deal math and the plain-language decision for each house.
// The rules match the Offer Tracker spreadsheet so the two always agree.
const { db } = require('./db');

const DEFAULTS = {
  offer_pct: 0.65,          // Most we'll pay = 65% of value after fixing, minus repairs
  repair_light: 10, repair_medium: 25, repair_heavy: 45, // $ per sq ft
  round_to: 1000,
  cogo_ltv: 0.70,           // Cogo lends up to 70% of value after fixing
  closing_pct: 0.05,        // 5% cushion for closing costs
  arv_cap: 200000,          // skip houses worth more than this after fixing
  cogo_max_houses: 4,
  weekly_goal: 5,
  refi_ltv: 0.75,           // refinance loan after 6 months
  target_resident: 'offenders', // offenders (1,000 ft rule) | predators (2,500 ft rule)
  followup1_days: 3, followup2_days: 10,
  cogo_approval_amount: 0,
  // Offer papers (filled into the contract and co-broker agreement)
  deposit: '1,000.00', escrow_agent: 'Landmark Title', closing_days: 28, county: 'Duval',
  license_no: '', cobroker_fee: '2.5%',
  // Cover letter signature blocks
  letter_phone: '(803) 361-9634', letter_email: 'william@wiwallace.com', letter_fsbo_site: 'https://freepropertyreview.com/', letter_agent_site: 'https://www.daltonwade.com/',
  // Rentals for SO housing
  rental_max_rent: 1700, rental_min_beds: 3, rental_city: 'Jacksonville', rental_state: 'FL',
  additional_terms: "1. Property is being purchased AS IS. Buyer is purchasing with private lender (hard money) financing.\n2. APPRAISAL/ARV CONTINGENCY: This Contract is contingent upon Buyer's lender's appraisal reflecting an after-repair value (ARV) of at least {ARV}. If the appraised ARV is less than {ARV}, Buyer may terminate this Contract by written notice to Seller prior to expiration of the Loan Approval Period, and the Deposit shall be refunded to Buyer.\n3. Buyer shall pay all closing costs, including those customarily paid by Seller under Paragraph 9(a) (documentary stamp taxes on deed, owner's title policy and title search), excluding Seller's liens, payoffs, Seller's attorney fees and any brokerage compensation owed by Seller.\n4. LICENSEE DISCLOSURE: William Wallace, a principal of Buyer, is a licensed Florida real estate sales associate with Dalton Wade Realty and is acting on behalf of Buyer in this transaction.\n5. Closing to be handled by Landmark Title. Buyer may assign this Contract without Seller's consent."
};

function settings() {
  const rows = db.prepare('SELECT key, value FROM app_settings').all();
  const s = { ...DEFAULTS };
  for (const r of rows) if (r.key in DEFAULTS) s[r.key] = typeof DEFAULTS[r.key] === 'number' ? Number(r.value) : r.value;
  return s;
}
function saveSettings(obj) {
  const up = db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(obj)) if (k in DEFAULTS) up.run(k, String(v));
}

const money = n => (n == null || isNaN(n) ? '' : '$' + Math.round(n).toLocaleString('en-US'));

function evaluate(d, s = settings()) {
  const rate = { Light: s.repair_light, Medium: s.repair_medium, Heavy: s.repair_heavy }[d.repair_level] ?? s.repair_medium;
  const repairs = (d.sqft || 0) * rate;
  const formula = Math.floor(((d.arv || 0) * s.offer_pct - repairs) / s.round_to) * s.round_to;
  const maxOffer = Math.max(0, d.list_price ? Math.min(d.list_price, formula) : formula);
  const price = d.agreed_price || maxOffer;
  const cogoMax = (d.arv || 0) * s.cogo_ltv;
  const closing = (d.arv || 0) * s.closing_pct;
  const leftOver = cogoMax - (price + repairs + closing);
  const financed = d.arv ? leftOver >= 0 : null;
  const refiLoan = (d.arv || 0) * s.refi_ltv;
  const cashBack = refiLoan - (price + repairs + closing);
  const pctList = d.list_price ? maxOffer / d.list_price : null;

  // Who can live there
  let residentFit = 'Check the address first';
  if (d.residency === 'Clear') residentFit = 'Any registered offender or predator';
  else if (d.residency === '1,000 ft OK only') residentFit = 'Registered offenders (not predators)';
  else if (d.residency === 'Too close') residentFit = 'Not for offender housing';
  const addressOk = d.use_for === 'Other use' ? true
    : d.residency === 'Clear' || (d.residency === '1,000 ft OK only' && s.target_resident === 'offenders');

  const checks = [
    { key: 'still_for_sale', label: 'Still for sale', ok: d.realtor_check === 'Active – matches', how: 'Checked on realtor.com the same day' },
    { key: 'price_works', label: 'Price works', ok: financed === true, how: 'The Cogo loan covers price, repairs and closing (100% financed)' },
    { key: 'address_ok', label: d.use_for === 'Other use' ? 'Address check (not needed: other use)' : 'Allowed address', ok: addressOk && (d.use_for === 'Other use' || !!d.residency_verified), how: 'Far enough from schools, parks and daycares, and verified with JSO or probation' },
    { key: 'comps_solid', label: 'Similar homes that sold back up the price', ok: !!d.comps_basis && !d.comps_weak, how: 'At least 3 fixed-up homes sold nearby in the last 6 months' },
    { key: 'offer_sent', label: 'Offer sent', ok: !!d.offer_sent_at, how: 'Signed contract and proof of funds emailed to the agent' }
  ];

  // Decision
  const skip = [];
  if (d.arv > s.arv_cap) skip.push(`Worth more than ${money(s.arv_cap)} after fixing`);
  if (d.use_for !== 'Other use' && d.residency === 'Too close') skip.push('Too close to a school, park or daycare for offender housing');
  if (d.use_for !== 'Other use' && d.residency === '1,000 ft OK only' && s.target_resident === 'predators') skip.push('Not far enough for predators (2,500 ft)');
  if (d.realtor_check === 'Pending / sold') skip.push('No longer for sale');
  if (financed === false) skip.push(`We would have to bring ${money(-leftOver)} of our own cash`);
  if (d.status === 'Dead') skip.push('Marked dead');

  let decision, why;
  const pre = checks.slice(0, 4);
  if (skip.length) { decision = 'PASS'; why = skip[0]; }
  else if (pre.every(c => c.ok)) { decision = 'GO'; why = 'Good deal: still for sale, fully financed, allowed address, solid comps.'; }
  else { decision = 'CHECK'; why = 'Check needed: ' + pre.filter(c => !c.ok).map(c => c.label.toLowerCase()).join(', ') + '.'; }

  // Next step, in the fixed order of the system
  const hasDoc = k => db.prepare('SELECT 1 FROM documents WHERE deal_id=? AND kind=?').get(d.id, k);
  let next;
  if (d.executed && !d.in_dotloop) next = { step: 'dotloop', label: 'Put the signed contract in dotloop for the broker' };
  else if (d.executed) next = { step: 'manage', label: d.status };
  else if (decision === 'PASS' && !['Under contract', 'Closed'].includes(d.status)) next = { step: 'skip', label: 'Skip this house' };
  else if (d.use_for !== 'Other use' && d.residency === 'Not checked') next = { step: 'residency', label: 'Run the residency check' };
  else if (d.use_for !== 'Other use' && !d.residency_verified) next = { step: 'verify', label: 'Verify the address with JSO or probation' };
  else if (!d.comps_basis || d.comps_weak) next = { step: 'comps', label: 'Confirm similar homes that sold nearby' };
  else if (d.realtor_check !== 'Active – matches') next = { step: 'realtor', label: 'Check it is still for sale on realtor.com' };
  else if (!d.picked_week) next = { step: 'pick', label: 'Pick it for this week' };
  else if (!hasDoc('contract') && !d.contract_signed) next = { step: 'contract', label: 'Build the offer papers' };
  else if (!hasDoc('pof')) next = { step: 'pof', label: 'Add the Cogo proof of funds' };
  else if (!d.contract_signed) next = { step: 'sign', label: 'Review & sign' };
  else if (!d.offer_sent_at) next = { step: 'send', label: 'Send to the agent' };
  else if (['Offer sent', 'Following up'].includes(d.status)) next = { step: 'wait', label: d.followup2_sent ? 'Waiting on the agent' : `Follow-up scheduled ${(!d.followup1_sent ? d.followup1_at : d.followup2_at).slice(0, 10)}` };
  else next = { step: 'manage', label: d.status };

  return {
    repairs, maxOffer, price, pctList, cogoMax, closing, leftOver, financed, refiLoan, cashBack,
    residentFit, checks, decision, why, next,
    plain: {
      asking: money(d.list_price), most: money(maxOffer), worth: money(d.arv), repairs: money(repairs),
      leftOver: money(leftOver), cashBack: money(cashBack)
    }
  };
}

module.exports = { settings, saveSettings, evaluate, money, DEFAULTS };
