// Rental houses William could lease for SO housing: pull active rentals at or under his max rent,
// then run the residency radius check on each one in the background.
const config = require('./config');
const calc = require('./calc');
const { db } = require('./db');
const residency = require('./residency');

let checking = false;

async function search() {
  if (!config.rentcast.apiKey) throw new Error('Add RENTCAST_API_KEY on Render to search rentals.');
  const s = calc.settings();
  const qs = new URLSearchParams({ city: s.rental_city, state: s.rental_state, status: 'Active', propertyType: 'Single Family', limit: '500' });
  const r = await fetch(`${config.rentcast.base}/listings/rental/long-term?${qs}`, { headers: { 'X-Api-Key': config.rentcast.apiKey, Accept: 'application/json' } });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error((j && (j.message || j.error)) || `Rental search failed (${r.status})`);
  const list = Array.isArray(j) ? j : [];
  const keep = list.filter(x => x.price && x.price <= s.rental_max_rent && (x.bedrooms || 0) >= s.rental_min_beds);
  const up = db.prepare(`INSERT INTO rentals (source_id, address, city, zip, lat, lng, rent, beds, baths, sqft, property_type, listed_on, days_on_market, contact_name, contact_phone, contact_email, office)
    VALUES (@source_id, @address, @city, @zip, @lat, @lng, @rent, @beds, @baths, @sqft, @property_type, @listed_on, @days_on_market, @contact_name, @contact_phone, @contact_email, @office)
    ON CONFLICT(source_id) DO UPDATE SET rent=excluded.rent, days_on_market=excluded.days_on_market, seen_at=datetime('now')`);
  let added = 0;
  db.transaction(() => {
    for (const x of keep) {
      const before = db.prepare('SELECT 1 FROM rentals WHERE source_id=?').get(String(x.id));
      const a = x.listingAgent || {}, o = x.listingOffice || {};
      up.run({
        source_id: String(x.id), address: x.addressLine1 || x.formattedAddress || '', city: x.city || '', zip: x.zipCode || '',
        lat: x.latitude || null, lng: x.longitude || null, rent: Math.round(x.price), beds: x.bedrooms || null, baths: x.bathrooms || null,
        sqft: x.squareFootage || null, property_type: x.propertyType || '', listed_on: (x.listedDate || '').slice(0, 10), days_on_market: x.daysOnMarket ?? null,
        contact_name: a.name || '', contact_phone: a.phone || o.phone || '', contact_email: a.email || o.email || '', office: o.name || ''
      });
      if (!before) added++;
    }
  })();
  checkPending();
  return { found: list.length, matching: keep.length, added };
}

// One at a time with a pause, to be polite to the free map service.
async function checkPending() {
  if (checking) return;
  checking = true;
  try {
    for (;;) {
      const x = db.prepare("SELECT * FROM rentals WHERE residency='Not checked' AND status!='Hidden' ORDER BY rent LIMIT 1").get();
      if (!x) break;
      try {
        const r = await residency.check({ address: `${x.address}, ${x.city || 'Jacksonville'}, FL ${x.zip || ''}`, lat: x.lat, lng: x.lng });
        db.prepare("UPDATE rentals SET residency=?, nearest_ft=?, residency_note=?, lat=?, lng=?, checked_at=datetime('now') WHERE id=?").run(r.result, r.nearestFeet, r.note, r.lat, r.lng, x.id);
      } catch (e) {
        db.prepare("UPDATE rentals SET residency='Could not check', residency_note=?, checked_at=datetime('now') WHERE id=?").run(e.message, x.id);
      }
      await new Promise(res => setTimeout(res, 2500));
    }
  } finally { checking = false; }
}

module.exports = { search, checkPending, isChecking: () => checking };
