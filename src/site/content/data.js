// Shared content for the public site (copied from freepropertyreview.com, Dec 3, 2026).
const PHONE = process.env.SITE_PHONE || '(904) 822-5506';
const phoneDigits = () => '+1' + PHONE.replace(/\D/g, '').slice(-10);

// Images: served from our own server. On first start the server copies them from the
// old REI Reply file host into the data disk so they keep working after REI Reply is off.
const IMAGES = {
  'logo.png': 'https://vibe.filesafe.space/1790810080544194159/attachments/cd11c7e7-3451-40e0-ae58-4f16653887db.png',
  'og.png': 'https://vibe.filesafe.space/1790810080544194159/assets/f7402b14-8e8a-43e7-beb2-5ca05c8c4277.png',
  'wilder-before.jpg': 'https://vibe.filesafe.space/1790810080544194159/attachments/44904a89-3c33-4c68-b448-9182b655281a.jpg',
  'wilder-after.jpg': 'https://vibe.filesafe.space/1790810080544194159/attachments/89fbfea9-269b-4d36-b0f6-087f8c55e4ae.jpg'
};

const STORIES = {
  s1: { tag: 'Seller Story #1', title: 'Inherited a House That Needed Repairs', quote: "I inherited a house that needed repairs, and I was struggling to keep up with the payments. I couldn't decide whether to rent it or sell it. William partnered with me, we did the repairs, and then we sold the house. It was easy as 1, 2, 3.", by: 'Jacksonville homeowner, shared with permission', chips: ['Partnered on repairs', 'Sold after the rehab', 'Stress-free from start to finish'] },
  s2: { tag: 'Seller Story #2', title: 'Rental Property Damaged by Tenants', quote: "My tenants damaged my rental and I didn't have the money for repairs. William helped me get the repairs funded based on the property itself, and he made the whole process simple.", by: 'Jacksonville homeowner, shared with permission', chips: ['Repair funding', 'Repairs got done', 'Simple process'], note: 'Funding terms and qualifications apply.' },
  s3: { tag: 'Seller Story #3', title: '7 Months Behind on My House', quote: 'I was 7 months behind on my house. William worked with my lender, listed the house as a short sale, and I was able to avoid foreclosure and move forward with peace of mind.', by: 'Jacksonville homeowner, shared with permission', chips: ['Worked with the lender', 'Short sale listing', 'Avoided foreclosure'] },
  wilder: { tag: 'Real Project', title: '7363 Wilder Ave: Rehabbed & Now Renting', place: '7363 Wilder Ave, Jacksonville, FL', quote: "We bought this property, completed the full rehab, and now it's a rent-ready home.", by: 'William Wallace, investor', photos: true }
};

const OPTIONS = [
  { key: 'cash', name: 'Quick Cash Sale', short: 'I buy the house as-is. No repairs, no showings, you pick the closing date.',
    tagline: 'Sell as-is for cash and close fast — no repairs, no listing, no commissions.',
    points: ["Fair as-is offer based on the property's current condition and value.", 'Close on your timeline.', 'No agent fees, no repair costs, no showings.'] },
  { key: 'funding', name: 'Repair Funding', short: 'The repairs get paid for up front and are repaid when you sell or refinance. Terms and qualifications apply.',
    tagline: "Don't sell yet — get the repairs funded and done, then decide.",
    points: ['We cover the renovation cost so repairs get completed.', "Increases the home's value before any sale or refinance.", 'Repay from proceeds only if/when you sell or refinance.'] },
  { key: 'partner', name: 'Repair & Profit Partnership', short: 'I fund and manage the renovation, the house sells at full price, and we share the profit under a clear written agreement.',
    tagline: 'If you have time and equity, renovate with us and split the profit.',
    points: ['We fund and manage the full renovation.', 'Sell at full retail value after repairs.', 'You share in the additional profit from the renovation.'] },
  { key: 'mls', name: 'List It on the MLS', short: 'I list your house as a licensed agent with Dalton Wade Realty.',
    tagline: 'List it as-is or after repairs — a licensed agent can market it to the right buyers for top dollar.',
    points: ['Full-market exposure on the MLS to owner-occupant buyers.', 'Professional photos, marketing, and a licensed agent representing you.', 'Often the highest net proceeds when the house needs little or no work.'] },
  { key: 'keep', name: 'Keep Your House', short: "If keeping it is best, I'll say so and help you plan for it.",
    tagline: "Don't want to sell? Start with the local help that can let you stay.",
    points: ['Jacksonville Foreclosure Intervention Program — up to $12,000 for eligible homeowners.', 'Free HUD-approved housing counseling.', "We'll only talk alternatives if keeping it isn't workable."] }
];

const SOLVER = {
  goals: ['Keep the property', 'Get repairs completed', 'Get cash now', 'Stop the monthly expenses', 'Sell the house', 'Not sure yet'],
  conditions: ['Move-in ready', 'Minor repairs needed', 'Major repairs needed', 'Needs full renovation', 'Damaged / unlivable'],
  occupancy: ['Owner-occupied', 'Vacant', 'Tenant-occupied', 'Family member living there'],
  timelines: ['ASAP (within 2 weeks)', '1–2 months', '3–6 months', 'No rush / just exploring']
};

const AREAS = ['Mandarin', 'Arlington', 'Southside', 'Westside', 'Northside', 'Orange Park', 'Atlantic Beach', 'Neptune Beach', 'Jacksonville Beach', 'St. Augustine', 'St. Johns', 'Green Cove Springs', 'Fernandina Beach', 'Middleburg'];

const DISCLOSURE = 'William Wallace is a licensed Florida real estate sales associate with Dalton Wade Realty, and a local investor. Any purchase by Free Property Review is a principal investment, not a brokerage service. Listing your property through William as your agent is a separate representation under Florida real estate license law. You are never obligated to use any particular service.';

// Sent by email when someone asks for the free guide.
const GUIDE_EMAIL = {
  subject: 'Your free Property Solutions Guide',
  body: (first) => `Hi ${first || 'there'},

Here's your free Property Solutions Guide from Free Property Review. Selling isn't your only option. Here are the paths most investors won't tell you about, in plain English.

1) QUICK CASH SALE: "We buy houses for cash" is one real option
An investor buys the house as-is. No repairs, no showings, no commissions, and you pick the closing date. The trade-off is price: a cash offer is the after-repair value, minus the repairs, minus the investor's margin (often 15–25%). It's the right call when you need to move fast, the house needs a lot of work, or there's little equity.

2) REPAIR FUNDING: fix the house without paying out of pocket
The repairs get paid for up front. The work gets done, the house is worth more, and the funding is repaid from the proceeds only when you sell or refinance. Best for vacant, inherited, rental, or investment homes with equity trapped behind needed repairs. Terms and qualifications apply.

3) REPAIR & PROFIT PARTNERSHIP: share the upside instead of giving it away
We fund and manage the full renovation, sell at full value, and split the additional profit under a clear written agreement. Because a renovated home sold at retail often brings 20–40% more than an as-is investor offer, this can put far more in your pocket when you have equity and a few months.

4) LIST IT ON THE MLS
When the house needs little work and you have 60–90 days, a full MLS listing with a licensed agent is often the highest net. William is a licensed Florida agent with Dalton Wade Realty, so this option is on the table too.

5) KEEP THE HOUSE: when it's actually the right call
If you're behind on payments and want to stay, start with the free local help: Jacksonville's Foreclosure Intervention Program (up to $12,000 for eligible homeowners) and free HUD-approved housing counselors.

YOUR QUICK WORKSHEET
- What is the house worth today, as-is? $______
- What would it be worth fixed up (ARV)? $______
- About how much are the repairs? $______
- What do you owe? $______
- When do you need to be done? ______

High equity + big repairs + time = look at Repair Funding or the Partnership.
Low equity or no time = a Quick Cash Sale.
Little work + time = the MLS.

Want William to run your actual numbers? Start your free Property Review (about 3 minutes):
https://freepropertyreview.com/#solver

Or call or text ${PHONE}.

William Wallace
Free Property Review · Jacksonville, FL

${DISCLOSURE}`
};

module.exports = { PHONE, phoneDigits, IMAGES, STORIES, OPTIONS, SOLVER, AREAS, DISCLOSURE, GUIDE_EMAIL };
