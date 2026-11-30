// Residency radius check: how close is an address to schools, child care, parks and playgrounds?
// Florida (775.215): registered offenders 1,000 ft. Jacksonville: sexual predators 2,500 ft.
// Distances are measured to the edge of the property when OpenStreetMap has its outline.
// Results are a screen, not a legal opinion: William still verifies with JSO / probation (step 2).
const config = require('./config');

const FT = 3.28084;
const LIMIT_OFFENDER = 1000, LIMIT_PREDATOR = 2500;
const SEARCH_M = 900; // ~2,950 ft, a little past the 2,500 ft rule
const UA = 'FPR-backoffice/1.0 (william@wiwallace.com)';

const CATEGORY = { school: 'School', childcare: 'Child care', park: 'Park', playground: 'Playground' };

function toRad(x) { return x * Math.PI / 180; }
function metersBetween(a, b) {
  const R = 6371000, dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Distance from a point to a polygon outline (0 if inside), using a local flat projection.
function metersToShape(p, pts) {
  if (!pts || !pts.length) return Infinity;
  const kx = 111320 * Math.cos(toRad(p.lat)), ky = 110540;
  const xy = pts.map(q => [(q.lng - p.lng) * kx, (q.lat - p.lat) * ky]);
  if (xy.length === 1) return Math.hypot(xy[0][0], xy[0][1]);
  let inside = false, best = Infinity;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
    const [xi, yi] = xy[i], [xj, yj] = xy[j];
    if ((yi > 0) !== (yj > 0) && 0 < (xj - xi) * (0 - yi) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi, dy = yj - yi, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(xi * dx + yi * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(xi + t * dx, yi + t * dy));
  }
  return inside ? 0 : best;
}

async function geocode(address) {
  const url = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(address);
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('Address lookup failed (' + r.status + ')');
  const m = (await r.json())?.result?.addressMatches?.[0];
  if (!m) throw new Error('Could not find that address on the map. Check the street and ZIP.');
  return { lat: m.coordinates.y, lng: m.coordinates.x, matched: m.matchedAddress };
}

async function osmPlaces(p) {
  const q = `[out:json][timeout:20];(
    nwr(around:${SEARCH_M},${p.lat},${p.lng})[amenity~"^(school|kindergarten|childcare|preschool)$"];
    nwr(around:${SEARCH_M},${p.lat},${p.lng})[leisure~"^(park|playground)$"];
  );out geom;`;
  let lastErr;
  for (const host of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']) {
    try {
      const r = await fetch(host, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(25000) });
      if (!r.ok) { lastErr = new Error('Map data service busy (' + r.status + ')'); continue; }
      const els = (await r.json()).elements || [];
      return els.map(e => {
        const t = e.tags || {};
        const cat = t.amenity === 'school' ? 'school' : ['kindergarten', 'childcare', 'preschool'].includes(t.amenity) ? 'childcare' : t.leisure === 'playground' ? 'playground' : 'park';
        let pts = [];
        if (e.type === 'node') pts = [{ lat: e.lat, lng: e.lon }];
        else if (e.geometry) pts = e.geometry.map(g => ({ lat: g.lat, lng: g.lon }));
        else if (e.members) pts = e.members.flatMap(m => (m.geometry || []).map(g => ({ lat: g.lat, lng: g.lon })));
        return { cat, name: t.name || CATEGORY[cat] + ' (no name on map)', meters: metersToShape(p, pts), source: 'OpenStreetMap', edge: e.type !== 'node' };
      });
    } catch (e) { lastErr = e.name === 'TimeoutError' ? new Error('Map data service timed out') : e; console.error('overpass', host, lastErr.message); }
  }
  throw lastErr || new Error('Map data service unavailable');
}

// Optional: Google Places adds businesses OpenStreetMap often misses (small and home daycares).
async function googlePlaces(p) {
  const key = config.google.mapsKey;
  if (!key) return [];
  const groups = [['school', ['school', 'primary_school', 'secondary_school']], ['childcare', ['child_care_agency', 'preschool']], ['park', ['park', 'playground']]];
  const out = [];
  for (const [cat, types] of groups) {
    const r = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.location,places.types' },
      body: JSON.stringify({ includedTypes: types, maxResultCount: 20, rankPreference: 'DISTANCE', locationRestriction: { circle: { center: { latitude: p.lat, longitude: p.lng }, radius: SEARCH_M } } }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) continue;
    for (const g of (await r.json()).places || []) {
      const c = cat === 'park' && (g.types || []).includes('playground') ? 'playground' : cat;
      out.push({ cat: c, name: g.displayName?.text || CATEGORY[c], meters: metersBetween(p, { lat: g.location.latitude, lng: g.location.longitude }), source: 'Google', edge: false });
    }
  }
  return out;
}

async function check({ address, lat, lng }) {
  let p = lat && lng ? { lat, lng, matched: address } : await geocode(address);
  const [osm, goo] = await Promise.all([osmPlaces(p), googlePlaces(p).catch(() => [])]);
  // merge near-duplicates (same category within 60 m and similar name)
  const all = [...osm, ...goo].filter(x => isFinite(x.meters)).map(x => ({ ...x, feet: Math.round(x.meters * FT) })).sort((a, b) => a.feet - b.feet);
  const seen = [], places = [];
  for (const x of all) {
    const key = x.cat + ':' + x.name.toLowerCase().replace(/[^a-z]/g, '').slice(0, 12);
    if (seen.includes(key)) continue; seen.push(key); places.push(x);
  }
  const within = places.filter(x => x.feet <= LIMIT_PREDATOR);
  const nearest = places[0];
  const result = !nearest || nearest.feet >= LIMIT_PREDATOR ? 'Clear' : nearest.feet >= LIMIT_OFFENDER ? '1,000 ft OK only' : 'Too close';
  const lines = within.slice(0, 8).map(x => `${CATEGORY[x.cat]}: ${x.name}, ${x.feet.toLocaleString('en-US')} ft${x.edge ? ' (to property edge)' : ''}`);
  const summary = result === 'Clear' ? 'Nothing within 2,500 ft. Works for registered offenders and sexual predators.'
    : result === '1,000 ft OK only' ? `Nearest is ${nearest.feet.toLocaleString('en-US')} ft. OK for registered offenders (1,000 ft), not for sexual predators in Jacksonville (2,500 ft).`
    : `${CATEGORY[nearest.cat]} ${nearest.feet.toLocaleString('en-US')} ft away: inside the 1,000 ft rule.`;
  const note = `${summary}${lines.length ? ' Within 2,500 ft: ' + lines.join('; ') + '.' : ''} Checked ${new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York' })} with ${goo.length ? 'OpenStreetMap + Google' : 'OpenStreetMap'}; confirm with JSO/probation.`;
  return { lat: p.lat, lng: p.lng, matched: p.matched, result, nearestFeet: nearest ? nearest.feet : null, places: within, note };
}

const mapsLink = (address, what) => 'https://www.google.com/maps/search/' + encodeURIComponent(`${what} near ${address}`);

module.exports = { check, geocode, mapsLink, LIMIT_OFFENDER, LIMIT_PREDATOR };
