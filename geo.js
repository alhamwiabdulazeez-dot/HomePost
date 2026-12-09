'use strict';
// UK place/postcode -> latitude/longitude using the free postcodes.io service (only the typed place or postcode is sent).
const { db } = require('./db');

async function getJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; } finally { clearTimeout(timer); }
}
const point = (o) => (o && typeof o.latitude === 'number' && typeof o.longitude === 'number' ? { lat: o.latitude, lng: o.longitude } : null);

async function geocode(postcode) {
  const pc = String(postcode).replace(/\s+/g, '').toUpperCase();
  let hit = point(((await getJson('https://api.postcodes.io/postcodes/' + encodeURIComponent(pc))) || {}).result);
  if (!hit) { // fall back to the area centre (outward code, e.g. BS6)
    const outward = pc.slice(0, -3);
    if (outward) hit = point(((await getJson('https://api.postcodes.io/outcodes/' + encodeURIComponent(outward))) || {}).result);
  }
  return hit;
}

const POSTCODE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?\s?\d[A-Za-z]{2}$/;
const OUTCODE = /^[A-Za-z]{1,2}\d[A-Za-z\d]?$/;
const BIG_PLACE = ['City', 'Town', 'Suburban Area', 'Village', 'Hamlet', 'Other Settlement'];
const placeCache = new Map();

// Turns what a visitor typed ("BS1 4DJ", "BS6", "Bristol") into a map point. Results are cached in memory.
async function geocodePlace(text) {
  const t = String(text || '').trim().slice(0, 60);
  if (!t) return null;
  const key = t.toLowerCase();
  if (placeCache.has(key)) return placeCache.get(key);
  let hit = null;
  if (POSTCODE.test(t)) hit = await geocode(t);
  else if (OUTCODE.test(t)) hit = point(((await getJson('https://api.postcodes.io/outcodes/' + encodeURIComponent(t))) || {}).result);
  else {
    const j = await getJson('https://api.postcodes.io/places?limit=10&q=' + encodeURIComponent(t));
    const list = (j && Array.isArray(j.result)) ? j.result : [];
    // Exact name first; otherwise the biggest kind of place (so "Hull" finds the city, not the village of Hull Bridge).
    const rank = (p) => { const i = BIG_PLACE.indexOf(p.local_type); return i < 0 ? 99 : i; };
    const exact = list.filter((p) => String(p.name_1).toLowerCase() === key && rank(p) < 99);
    // A city or town whose name starts with the search ("Newcastle" -> "Newcastle upon Tyne") beats an exact-named village.
    const prefixed = list.filter((p) => rank(p) <= 1 && String(p.name_1).toLowerCase().startsWith(key + ' ')).sort((a, b) => rank(a) - rank(b))[0];
    let best = exact.sort((a, b) => rank(a) - rank(b))[0];
    if (prefixed && (!best || rank(prefixed) < rank(best))) best = prefixed;
    best = best || list.filter((p) => rank(p) < 99).sort((a, b) => rank(a) - rank(b))[0] || list[0];
    hit = point(best);
  }
  if (hit) { if (placeCache.size > 500) placeCache.clear(); placeCache.set(key, hit); }
  return hit;
}

async function geocodeListing(id) {
  const l = db.prepare('SELECT postcode FROM listings WHERE id = ?').get(id);
  if (!l) return;
  const hit = await geocode(l.postcode);
  if (hit) db.prepare('UPDATE listings SET lat = ?, lng = ? WHERE id = ?').run(hit.lat, hit.lng, id);
}

async function backfill() {
  const rows = db.prepare('SELECT id FROM listings WHERE lat IS NULL AND removed = 0 LIMIT 100').all();
  for (const r of rows) await geocodeListing(r.id);
}

// Great-circle distance in miles.
function miles(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(a));
}

module.exports = { geocode, geocodePlace, geocodeListing, backfill, miles };
