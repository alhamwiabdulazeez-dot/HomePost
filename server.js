'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, DATA_DIR } = require('./db');
const mail = require('./mail');
const geo = require('./geo');

const PORT = process.env.PORT || 3000;
const LISTING_FEE_PENCE = 999; // per listing, per 30 days
const LISTING_DAYS = 30;
const FEATURE_FEE_PENCE = 599; // optional boost: top of search + gold badge
const FEATURE_DAYS = 7;
const DAY = 86400000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const MAX_BODY = 20 * 1024 * 1024;
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
};
const PROPERTY_TYPES = ['Detached', 'Semi-detached', 'Terraced', 'Flat', 'Room / house share', 'Bungalow', 'Cottage', 'Land', 'Other'];
const ROOM_TYPE = 'Room / house share';
// Launch offer: a first-time seller can press "Free First List" to publish without paying, until this many
// accounts have used it. Set FREE_LISTINGS to change the number; 0 switches the offer off.
const FREE_LISTINGS = Math.max(0, Number(process.env.FREE_LISTINGS ?? 50) || 0);
const GUIDE = require('./public/guide.js'); // landlord guide text, shared with the browser

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const now = () => Date.now();
const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};
const str = (v, max, name, { required = true } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) throw new HttpError(400, `${name} is required`);
  if (s.length > max) throw new HttpError(400, `${name} is too long (max ${max})`);
  return s;
};
const int = (v, name, min, max) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} must be a whole number between ${min} and ${max}`);
  return n;
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}
function verifyPassword(password, hash, salt) {
  const a = Buffer.from(crypto.scryptSync(password, salt, 64).toString('hex'));
  const b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).hp_session;
  if (!token) return null;
  const row = db.prepare(
    'SELECT u.id, u.name, u.email, u.phone, u.suspended, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'
  ).get(token);
  if (!row || row.expires_at < now() || row.suspended) return null;
  return { id: row.id, name: row.name, email: row.email, phone: row.phone, is_admin: isAdmin(row.email) };
}
function requireUser(req) {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, 'Please log in');
  return u;
}
// Admins are chosen by email address in the ADMIN_EMAILS environment variable (comma-separated).
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
function isAdmin(email) { return ADMIN_EMAILS.includes(String(email).toLowerCase()); }
function requireAdmin(req) {
  const u = requireUser(req);
  if (!u.is_admin) throw new HttpError(403, 'Admins only');
  return u;
}
function audit(admin, action, target, note = '') {
  db.prepare('INSERT INTO audit_log (admin_email, action, target, note, created_at) VALUES (?,?,?,?,?)').run(admin.email, action, target, String(note).slice(0, 500), now());
}
function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = 14 * 24 * 3600;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)').run(token, userId, now() + maxAge * 1000);
  return `hp_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${SECURE}`;
}

// simple per-IP rate limit for auth endpoints
const attempts = new Map();
// Behind a host's proxy every request seems to come from the proxy, so with TRUST_PROXY=1 read the visitor's address from X-Forwarded-For.
function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') { const x = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim(); if (x) return x; }
  return req.socket.remoteAddress;
}
function rateLimit(req, key, limit, windowMs) {
  const k = `${key}:${clientIp(req)}`;
  const t = now();
  const arr = (attempts.get(k) || []).filter((x) => t - x < windowMs);
  if (arr.length >= limit) throw new HttpError(429, 'Too many attempts, try again later');
  arr.push(t);
  attempts.set(k, arr);
}

function isLive(l) { return !l.removed && l.paid_until > now(); }
function publicListing(l, { includeStatus = false } = {}) {
  const out = {
    id: l.id, title: l.title, description: l.description, listing_type: l.listing_type,
    price: l.price, property_type: l.property_type, bedrooms: l.bedrooms, bathrooms: l.bathrooms,
    address: l.address, city: l.city, postcode: l.postcode, images: JSON.parse(l.images),
    created_at: l.created_at, seller_name: l.seller_name,
    featured: l.featured_until > now(), lat: l.lat, lng: l.lng, is_test: !!l.is_test,
  };
  if (includeStatus) {
    out.paid_until = l.paid_until;
    out.featured_until = l.featured_until;
    out.status = l.removed === 2 ? 'moderated' : l.removed ? 'removed' : l.paid_until > now() ? 'live' : l.paid_until === 0 ? 'unpaid' : 'expired';
  }
  return out;
}

function saveImages(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > MAX_IMAGES) throw new HttpError(400, `Maximum ${MAX_IMAGES} photos`);
  const saved = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    if (/^\/uploads\/[a-f0-9]{32}\.(jpg|png|webp)$/.test(item)) { saved.push(item); continue; } // existing
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(item);
    if (!m) throw new HttpError(400, 'Photos must be JPEG, PNG or WebP');
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'Each photo must be under 3 MB');
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    saved.push('/uploads/' + name);
  }
  return saved;
}

function listingFields(b) {
  const listing_type = b.listing_type;
  if (!['sale', 'rent'].includes(listing_type)) throw new HttpError(400, 'Choose For sale or To rent');
  const property_type = PROPERTY_TYPES.includes(b.property_type) ? b.property_type : (() => { throw new HttpError(400, 'Invalid property type'); })();
  const postcode = str(b.postcode, 10, 'Postcode').toUpperCase();
  if (!/^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/.test(postcode)) throw new HttpError(400, 'Enter a valid UK postcode');
  return {
    title: str(b.title, 120, 'Title'),
    description: str(b.description, 5000, 'Description'),
    listing_type, property_type, postcode,
    price: int(b.price, 'Price', 1, 1000000000),
    bedrooms: int(b.bedrooms, 'Bedrooms', 0, 30),
    bathrooms: int(b.bathrooms, 'Bathrooms', 0, 30),
    address: str(b.address, 200, 'Address'),
    city: str(b.city, 80, 'Town/city'),
  };
}

// ---------- payments (pluggable) ----------
// Test-mode provider: no card details are ever collected or stored.
// To go live, replace `charge` with a Stripe Checkout session + webhook that calls `activateListing`.
const paymentProvider = {
  name: 'test-mode',
  charge(amountPence) { return { ok: true, reference: 'test_' + crypto.randomBytes(8).toString('hex'), amountPence }; },
};
// kind 'listing': keeps the listing live for LISTING_DAYS. kind 'featured': pins it to the top of search for FEATURE_DAYS.
function activateListing(listing, userId, result, providerName = paymentProvider.name, kind = 'listing') {
  let until;
  if (kind === 'featured') {
    until = Math.max(listing.featured_until, now()) + FEATURE_DAYS * DAY;
    db.prepare('UPDATE listings SET featured_until = ? WHERE id = ?').run(until, listing.id);
  } else {
    until = Math.max(listing.paid_until, now()) + LISTING_DAYS * DAY; // renewing early extends, doesn't waste days
    db.prepare('UPDATE listings SET paid_until = ?, published_at = CASE WHEN published_at = 0 THEN ? ELSE published_at END WHERE id = ?').run(until, now(), listing.id);
  }
  db.prepare('INSERT INTO payments (listing_id, user_id, amount_pence, provider, reference, kind, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(listing.id, userId, result.amountPence, providerName, result.reference, kind, now());
  const seller = db.prepare('SELECT name, email FROM users WHERE id = ?').get(userId);
  if (seller) mail.send('receipt', seller.email, { seller, listing, kind, amountPence: result.amountPence, until, reference: result.reference });
  return until;
}

// ---------- Stripe (optional; enabled by env vars, otherwise test mode above) ----------
// STRIPE_SECRET_KEY=sk_test_...  STRIPE_WEBHOOK_SECRET=whsec_...  BASE_URL=http://localhost:3000
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const SECURE = BASE_URL.startsWith('https://') ? '; Secure' : ''; // on the live https site, cookies only travel over HTTPS

async function stripeApi(method, endpoint, params) {
  const r = await fetch('https://api.stripe.com' + endpoint, {
    method,
    headers: { Authorization: 'Bearer ' + STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString() : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('Stripe error:', data.error && data.error.message); throw new HttpError(502, 'Payment provider error, please try again'); }
  return data;
}

// Activates the listing once per paid Checkout Session (session id stored as the payment reference).
function fulfilCheckoutSession(session) {
  if (session.payment_status !== 'paid' || !session.metadata) return false;
  const listingId = Number(session.metadata.listing_id);
  const userId = Number(session.metadata.user_id);
  const l = db.prepare('SELECT * FROM listings WHERE id = ? AND user_id = ? AND removed = 0').get(listingId, userId);
  if (!l) return false;
  if (db.prepare('SELECT 1 FROM payments WHERE reference = ?').get(session.id)) return true; // already applied
  const kind = session.metadata.kind === 'featured' ? 'featured' : 'listing';
  activateListing(l, userId, { amountPence: session.amount_total || (kind === 'featured' ? FEATURE_FEE_PENCE : LISTING_FEE_PENCE), reference: session.id }, 'stripe', kind);
  return true;
}

function verifyStripeSignature(raw, header) {
  if (!STRIPE_WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((x) => x.split('=')).filter((x) => x.length === 2));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = crypto.createHmac('sha256', STRIPE_WEBHOOK_SECRET).update(`${t}.${raw}`).digest('hex');
  const given = header.split(',').filter((x) => x.startsWith('v1=')).map((x) => x.slice(3));
  return given.some((g) => g.length === expected.length && crypto.timingSafeEqual(Buffer.from(g), Buffer.from(expected)));
}

// ---------- API routes ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

route('GET', '/api/config', () => ({
  free_left: freeLeft(), fee_pence: LISTING_FEE_PENCE, days: LISTING_DAYS, feature_fee_pence: FEATURE_FEE_PENCE, feature_days: FEATURE_DAYS,
  property_types: PROPERTY_TYPES, payment_mode: STRIPE_KEY ? 'stripe' : paymentProvider.name,
  // Map tiles: set MAP_TILE_URL (e.g. a Geoapify/MapTiler tile address with your key) and MAP_ATTRIBUTION for production; falls back to OpenStreetMap.
  map_tiles: process.env.MAP_TILE_URL || '', map_attribution: process.env.MAP_ATTRIBUTION || '',
}));

route('POST', '/api/signup', (req, res, p, body) => {
  rateLimit(req, 'auth', 20, 15 * 60000);
  const name = str(body.name, 80, 'Name');
  const email = str(body.email, 200, 'Email').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address');
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be at least 8 characters');
  const phone = str(body.phone, 30, 'Phone', { required: false });
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'An account with that email already exists');
  const { hash, salt } = hashPassword(password);
  const r = db.prepare('INSERT INTO users (name,email,phone,password_hash,salt,terms_accepted_at,created_at) VALUES (?,?,?,?,?,?,?)').run(name, email, phone, hash, salt, now(), now());
  mail.send('welcome', email, { name });
  const cookie = startSession(res, Number(r.lastInsertRowid));
  return { status: 201, headers: { 'Set-Cookie': cookie }, body: { user: { id: Number(r.lastInsertRowid), name, email, phone, is_admin: isAdmin(email) } } };
});

route('POST', '/api/login', (req, res, p, body) => {
  rateLimit(req, 'auth', 20, 15 * 60000);
  const email = str(body.email, 200, 'Email').toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!u || !verifyPassword(password, u.password_hash, u.salt)) throw new HttpError(401, 'Incorrect email or password');
  if (u.suspended) throw new HttpError(403, 'This account has been suspended. Contact support if you think this is a mistake.');
  const cookie = startSession(res, u.id);
  return { headers: { 'Set-Cookie': cookie }, body: { user: { id: u.id, name: u.name, email: u.email, phone: u.phone, is_admin: isAdmin(u.email) } } };
});

route('POST', '/api/logout', (req) => {
  const token = parseCookies(req).hp_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  return { headers: { 'Set-Cookie': 'hp_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' }, body: { ok: true } };
});

route('GET', '/api/me', (req) => {
  const user = currentUser(req);
  return { user: user && { ...user, free_listing: freeEligible(user.id), free_note: freeBlocked(user.id) } };
});

// Public search (buyers, free). Only live (paid) listings appear.
// `get(key)` returns the filter value or null; shared by search and saved-search alerts.
function buildSearch(get) {
  const where = ['l.removed = 0', 'l.paid_until > ?'];
  const args = [now()];
  if (['sale', 'rent'].includes(get('type'))) { where.push('l.listing_type = ?'); args.push(get('type')); }
  const loc = (get('location') || '').trim().slice(0, 60);
  if (loc) {
    where.push('(l.city LIKE ? OR l.postcode LIKE ? OR l.address LIKE ?)');
    const like = '%' + loc.replace(/[%_\\]/g, '') + '%';
    args.push(like, like, like);
  }
  const num = (k) => { const n = parseInt(get(k), 10); return Number.isFinite(n) ? n : null; };
  if (num('min_price') !== null) { where.push('l.price >= ?'); args.push(num('min_price')); }
  if (num('max_price') !== null) { where.push('l.price <= ?'); args.push(num('max_price')); }
  if (num('min_beds') !== null) { where.push('l.bedrooms >= ?'); args.push(num('min_beds')); }
  if (PROPERTY_TYPES.includes(get('property_type'))) { where.push('l.property_type = ?'); args.push(get('property_type')); }
  return { where, args, num };
}

// Works out the centre for a radius search: the visitor's coordinates ("near me") or a typed town/postcode.
async function resolveCenter(req, get) {
  const lat = parseFloat(get('lat')), lng = parseFloat(get('lng'));
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    if (lat < 49 || lat > 61 || lng < -9 || lng > 2.5) throw new HttpError(400, 'HomePost currently covers the UK only');
    return { lat, lng, label: 'your location' };
  }
  const text = (get('location') || '').trim();
  if (!text) throw new HttpError(400, 'Enter a town or postcode, or use “Near me”, to search by distance');
  rateLimit(req, 'geo', 60, 60000);
  const hit = await geo.geocodePlace(text);
  if (!hit) throw new HttpError(400, `We couldn't find “${text.slice(0, 40)}”. Try a postcode or a nearby town.`);
  return { ...hit, label: text };
}
function parseRadius(get) {
  const r = parseFloat(get('radius'));
  return Number.isFinite(r) && r > 0 && r <= 50 ? r : null;
}
// Candidate rows inside the radius, nearest first by default. A bounding box narrows the SQL; exact distance is checked here.
function withinRadius(where, args, center, radius, order, sortKey) {
  const dLat = radius / 69, dLng = radius / (69 * Math.cos((center.lat * Math.PI) / 180));
  const rows = db.prepare(
    `SELECT l.*, u.name seller_name FROM listings l JOIN users u ON u.id = l.user_id
     WHERE ${where.join(' AND ')} AND l.lat BETWEEN ? AND ? AND l.lng BETWEEN ? AND ? ORDER BY ${order} LIMIT 1000`
  ).all(...args, center.lat - dLat, center.lat + dLat, center.lng - dLng, center.lng + dLng)
    .map((r) => ({ r, d: geo.miles(center.lat, center.lng, r.lat, r.lng) })).filter((x) => x.d <= radius);
  if (!sortKey || sortKey === 'nearest') rows.sort((a, b) => a.d - b.d);
  return rows;
}

route('GET', '/api/listings', async (req, res, p, body, q) => {
  const radius = parseRadius((k) => q.get(k));
  const center = radius ? await resolveCenter(req, (k) => q.get(k)) : null;
  // In a radius search the typed place is a map point, not a text filter.
  const { where, args, num } = buildSearch((k) => (center && k === 'location' ? null : q.get(k)));
  if (q.get('featured') === '1') { where.push('l.featured_until > ?'); args.push(now()); }
  const sorts = { newest: 'l.created_at DESC', price_asc: 'l.price ASC', price_desc: 'l.price DESC' };
  let order = sorts[q.get('sort')] || sorts.newest;
  // Featured listings float to the top, but only when sorting by newest (price sorts stay strictly by price).
  if (order === sorts.newest) order = `(l.featured_until > ${now()}) DESC, ${order}`;
  if (center) {
    const found = withinRadius(where, args, center, radius, order, q.get('sort'));
    const mk = (x) => ({ ...publicListing(x.r), distance: Math.round(x.d * 10) / 10 });
    if (q.get('map') === '1') {
      return { center, radius, listings: found.slice(0, 300).map((x) => { const o = mk(x); return { id: o.id, title: o.title, price: o.price, listing_type: o.listing_type, lat: o.lat, lng: o.lng, city: o.city, bedrooms: o.bedrooms, image: o.images[0] || null, featured: o.featured, distance: o.distance }; }) };
    }
    const pg = Math.max(1, num('page') || 1), per = 12;
    return { total: found.length, page: pg, per_page: per, center, radius, listings: found.slice((pg - 1) * per, pg * per).map(mk) };
  }
  if (q.get('map') === '1') { // lightweight payload for the map view
    const rows = db.prepare(`SELECT l.* , u.name seller_name FROM listings l JOIN users u ON u.id = l.user_id WHERE ${where.join(' AND ')} AND l.lat IS NOT NULL ORDER BY ${order} LIMIT 300`).all(...args);
    return { listings: rows.map((r) => { const o = publicListing(r); return { id: o.id, title: o.title, price: o.price, listing_type: o.listing_type, lat: o.lat, lng: o.lng, city: o.city, bedrooms: o.bedrooms, image: o.images[0] || null, featured: o.featured }; }) };
  }
  const page = Math.max(1, num('page') || 1);
  const perPage = 12;
  const total = db.prepare(`SELECT COUNT(*) c FROM listings l WHERE ${where.join(' AND ')}`).get(...args).c;
  const rows = db.prepare(
    `SELECT l.*, u.name seller_name FROM listings l JOIN users u ON u.id = l.user_id WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`
  ).all(...args, perPage, (page - 1) * perPage);
  return { total, page, per_page: perPage, listings: rows.map((r) => publicListing(r)) };
});

route('GET', '/api/listings/:id', (req, res, p) => {
  const l = db.prepare('SELECT l.*, u.name seller_name FROM listings l JOIN users u ON u.id = l.user_id WHERE l.id = ?').get(Number(p.id));
  if (!l) throw new HttpError(404, 'Listing not found');
  const me = currentUser(req);
  const owner = me && me.id === l.user_id;
  if (!isLive(l) && !owner) throw new HttpError(404, 'This listing is no longer available');
  const fav = me ? !!db.prepare('SELECT 1 FROM favourites WHERE user_id=? AND listing_id=?').get(me.id, l.id) : false;
  return { listing: publicListing(l, { includeStatus: owner }), is_owner: !!owner, favourited: fav };
});

// Seller section
route('GET', '/api/my/listings', (req) => {
  const u = requireUser(req);
  const rows = db.prepare(
    `SELECT l.*, u.name seller_name, (SELECT COUNT(*) FROM enquiries e WHERE e.listing_id = l.id) enquiry_count
     FROM listings l JOIN users u ON u.id = l.user_id WHERE l.user_id = ? AND l.removed IN (0, 2) ORDER BY l.created_at DESC`
  ).all(u.id);
  return { listings: rows.map((r) => ({ ...publicListing(r, { includeStatus: true }), enquiry_count: r.enquiry_count })) };
});

const freeLeft = () => Math.max(0, FREE_LISTINGS - db.prepare('SELECT COUNT(*) c FROM users WHERE free_used = 1').get().c);
// Free offer is for people who have never had a listing live (paid, admin-published or free).
// Why this account can't have the free listing (null = it can), so the publish page can say so.
function freeBlocked(userId) {
  if (freeLeft() <= 0) return 'The free first listing offer has ended.';
  const had = db.prepare('SELECT free_used FROM users WHERE id = ?').get(userId).free_used
    || db.prepare('SELECT 1 FROM payments WHERE user_id = ?').get(userId)
    || db.prepare('SELECT 1 FROM listings WHERE user_id = ? AND paid_until > 0').get(userId);
  return had ? 'The free listing is for first listings only, and this account has already had a listing published.' : null;
}
const freeEligible = (userId) => !freeBlocked(userId);
function publishFree(l, u) {
  const until = now() + LISTING_DAYS * DAY;
  db.prepare('UPDATE listings SET paid_until = ?, published_at = ? WHERE id = ?').run(until, now(), l.id);
  db.prepare('UPDATE users SET free_used = 1 WHERE id = ?').run(u.id);
  db.prepare('INSERT INTO payments (listing_id, user_id, amount_pence, provider, reference, kind, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(l.id, u.id, 0, 'founding-free', 'free_' + crypto.randomBytes(6).toString('hex'), 'listing', now());
  // Nobody paid, so tell the admins to look the new listing over.
  for (const to of ADMIN_EMAILS) mail.send('freeListing', to, { seller: u, listing: l, left: freeLeft() });
  return until;
}

route('POST', '/api/listings', (req, res, p, body) => {
  const u = requireUser(req);
  const f = listingFields(body);
  const images = saveImages(body.images);
  const r = db.prepare(
    `INSERT INTO listings (user_id,title,description,listing_type,price,property_type,bedrooms,bathrooms,address,city,postcode,images,paid_until,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?)`
  ).run(u.id, f.title, f.description, f.listing_type, f.price, f.property_type, f.bedrooms, f.bathrooms, f.address, f.city, f.postcode, JSON.stringify(images), now());
  geo.geocodeListing(Number(r.lastInsertRowid)).catch(() => {});
  const id = Number(r.lastInsertRowid);
  return { status: 201, body: { id } };
});

function ownedListing(req, id) {
  const u = requireUser(req);
  const l = db.prepare('SELECT * FROM listings WHERE id = ? AND removed = 0').get(Number(id));
  if (!l || l.user_id !== u.id) throw new HttpError(404, 'Listing not found');
  return { u, l };
}

route('PUT', '/api/listings/:id', (req, res, p, body) => {
  const { l } = ownedListing(req, p.id);
  const f = listingFields(body);
  const images = saveImages(body.images);
  db.prepare(
    `UPDATE listings SET title=?,description=?,listing_type=?,price=?,property_type=?,bedrooms=?,bathrooms=?,address=?,city=?,postcode=?,images=? WHERE id=?`
  ).run(f.title, f.description, f.listing_type, f.price, f.property_type, f.bedrooms, f.bathrooms, f.address, f.city, f.postcode, JSON.stringify(images), l.id);
  if (f.postcode !== l.postcode) { db.prepare('UPDATE listings SET lat = NULL, lng = NULL WHERE id = ?').run(l.id); geo.geocodeListing(l.id).catch(() => {}); }
  return { ok: true };
});

route('DELETE', '/api/listings/:id', (req, res, p) => {
  const { l } = ownedListing(req, p.id);
  db.prepare('UPDATE listings SET removed = 1 WHERE id = ?').run(l.id);
  return { ok: true };
});

async function payFor(kind, u, l) {
  const featured = kind === 'featured';
  const amount = featured ? FEATURE_FEE_PENCE : LISTING_FEE_PENCE;
  if (featured && !isLive(l)) throw new HttpError(400, 'Pay the listing fee first: only live listings can be featured');
  if (STRIPE_KEY) {
    // Real payments: send the seller to Stripe-hosted Checkout (card details never touch this server).
    const s = await stripeApi('POST', '/v1/checkout/sessions', {
      mode: 'payment',
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': 'gbp',
      'line_items[0][price_data][unit_amount]': amount,
      'line_items[0][price_data][product_data][name]': featured ? `HomePost Featured boost (${FEATURE_DAYS} days)` : `HomePost listing (${LISTING_DAYS} days)`,
      'line_items[0][price_data][product_data][description]': l.title.slice(0, 200),
      client_reference_id: String(l.id),
      customer_email: u.email,
      'metadata[listing_id]': l.id,
      'metadata[user_id]': u.id,
      'metadata[kind]': kind,
      success_url: `${BASE_URL}/dashboard?paid=1&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${BASE_URL}/${featured ? 'feature' : 'pay'}/${l.id}`,
    });
    return { checkout_url: s.url };
  }
  const result = paymentProvider.charge(amount, { listingId: l.id });
  if (!result.ok) throw new HttpError(402, 'Payment failed');
  const until = activateListing(l, u.id, result, paymentProvider.name, kind);
  return { ok: true, until, amount_pence: amount, reference: result.reference };
}
route('POST', '/api/listings/:id/pay', async (req, res, p) => {
  const { u, l } = ownedListing(req, p.id);
  if (freeEligible(u.id)) return { ok: true, free: true, until: publishFree(l, u) };
  return payFor('listing', u, l);
});
route('POST', '/api/listings/:id/feature', async (req, res, p) => { const { u, l } = ownedListing(req, p.id); return payFor('featured', u, l); });

// Called when the seller returns from Stripe; verifies the session with Stripe and activates (idempotent).
route('GET', '/api/stripe/confirm', async (req, res, p, body, q) => {
  const u = requireUser(req);
  if (!STRIPE_KEY) throw new HttpError(404, 'Not found');
  const id = q.get('session_id') || '';
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new HttpError(400, 'Invalid session');
  const session = await stripeApi('GET', '/v1/checkout/sessions/' + id);
  if (Number(session.metadata && session.metadata.user_id) !== u.id) throw new HttpError(403, 'Not your payment');
  return { ok: true, paid: fulfilCheckoutSession(session) };
});

route('GET', '/api/my/enquiries', (req) => {
  const u = requireUser(req);
  const received = db.prepare(
    `SELECT e.id, e.message, e.phone, e.created_at, l.id listing_id, l.title, f.name from_name, f.email from_email
     FROM enquiries e JOIN listings l ON l.id = e.listing_id JOIN users f ON f.id = e.from_user_id
     WHERE l.user_id = ? ORDER BY e.created_at DESC LIMIT 200`
  ).all(u.id);
  const sent = db.prepare(
    `SELECT e.id, e.message, e.created_at, l.id listing_id, l.title FROM enquiries e JOIN listings l ON l.id = e.listing_id
     WHERE e.from_user_id = ? ORDER BY e.created_at DESC LIMIT 200`
  ).all(u.id);
  return { received, sent };
});

// Buyer actions
route('POST', '/api/listings/:id/enquiries', (req, res, p, body) => {
  const u = requireUser(req);
  rateLimit(req, 'enquiry', 15, 60 * 60000);
  const l = db.prepare('SELECT * FROM listings WHERE id = ?').get(Number(p.id));
  if (!l || !isLive(l)) throw new HttpError(404, 'Listing not found');
  if (l.user_id === u.id) throw new HttpError(400, "You can't enquire on your own listing");
  if (l.is_test) throw new HttpError(400, 'This is a test listing, not a real property, so messages are turned off.');
  const message = str(body.message, 2000, 'Message');
  const phone = str(body.phone, 30, 'Phone', { required: false });
  db.prepare('INSERT INTO enquiries (listing_id, from_user_id, message, phone, created_at) VALUES (?,?,?,?,?)').run(l.id, u.id, message, phone, now());
  const seller = db.prepare('SELECT name, email FROM users WHERE id = ?').get(l.user_id);
  mail.send('enquiryToSeller', seller.email, { seller, buyer: u, listing: l, message, phone });
  mail.send('enquiryReceipt', u.email, { buyer: u, listing: l });
  return { status: 201, body: { ok: true } };
});

// Saved searches + email alerts
const SEARCH_KEYS = ['type', 'location', 'radius', 'min_price', 'max_price', 'min_beds', 'property_type'];
function cleanSearchParams(obj) {
  const out = {};
  for (const k of SEARCH_KEYS) {
    const v = obj && obj[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 60);
  }
  return out;
}
function searchLabel(p) {
  const bits = [];
  if (p.type) bits.push(p.type === 'sale' ? 'For sale' : 'To rent');
  if (p.property_type) bits.push(p.property_type);
  if (p.min_beds) bits.push(p.min_beds + '+ beds');
  if (p.location) bits.push(p.radius ? `within ${p.radius} miles of ${p.location}` : 'in ' + p.location);
  if (p.min_price || p.max_price) bits.push(`£${p.min_price || 0}${p.max_price ? '–£' + p.max_price : '+'}`);
  return bits.join(', ') || 'All properties';
}
route('GET', '/api/my/saved-searches', (req) => {
  const u = requireUser(req);
  const rows = db.prepare('SELECT id, params, label, created_at FROM saved_searches WHERE user_id = ? ORDER BY created_at DESC').all(u.id);
  return { searches: rows.map((r) => ({ id: r.id, label: r.label, params: JSON.parse(r.params), created_at: r.created_at })) };
});
route('POST', '/api/saved-searches', (req, res, p, body) => {
  const u = requireUser(req);
  const params = cleanSearchParams(body.params);
  if (db.prepare('SELECT COUNT(*) c FROM saved_searches WHERE user_id = ?').get(u.id).c >= 10) throw new HttpError(400, 'You can save up to 10 searches');
  const label = searchLabel(params);
  const r = db.prepare('INSERT INTO saved_searches (user_id, params, label, last_checked, created_at) VALUES (?,?,?,?,?)').run(u.id, JSON.stringify(params), label, now(), now());
  return { status: 201, body: { id: Number(r.lastInsertRowid), label } };
});
route('DELETE', '/api/saved-searches/:id', (req, res, p) => {
  const u = requireUser(req);
  db.prepare('DELETE FROM saved_searches WHERE id = ? AND user_id = ?').run(Number(p.id), u.id);
  return { ok: true };
});

// UK GDPR: let people delete their account and data.
route('DELETE', '/api/me', (req, res, p, body) => {
  const u = requireUser(req);
  const row = db.prepare('SELECT password_hash, salt FROM users WHERE id = ?').get(u.id);
  if (!verifyPassword(typeof body.password === 'string' ? body.password : '', row.password_hash, row.salt)) throw new HttpError(403, 'Incorrect password');
  db.prepare('DELETE FROM users WHERE id = ?').run(u.id); // cascades to sessions, listings, enquiries, favourites, saved searches
  return { headers: { 'Set-Cookie': 'hp_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' }, body: { ok: true } };
});

// ---------- Reports (any logged-in user) ----------
const REPORT_REASONS = ['Scam or fraud', 'Misleading price or photos', 'Property not available', 'Duplicate listing', 'Inappropriate content', 'Other'];
route('GET', '/api/report-reasons', () => ({ reasons: REPORT_REASONS }));
route('POST', '/api/listings/:id/report', (req, res, p, body) => {
  const u = requireUser(req);
  rateLimit(req, 'report', 10, 60 * 60000);
  const l = db.prepare('SELECT * FROM listings WHERE id = ?').get(Number(p.id));
  if (!l || !isLive(l)) throw new HttpError(404, 'Listing not found');
  if (l.user_id === u.id) throw new HttpError(400, "You can't report your own listing");
  if (!REPORT_REASONS.includes(body.reason)) throw new HttpError(400, 'Choose a reason');
  const details = str(body.details, 1000, 'Details', { required: false });
  if (db.prepare("SELECT 1 FROM reports WHERE listing_id = ? AND reporter_id = ? AND status = 'open'").get(l.id, u.id)) throw new HttpError(409, 'You have already reported this listing. We will review it.');
  db.prepare('INSERT INTO reports (listing_id, reporter_id, reason, details, created_at) VALUES (?,?,?,?,?)').run(l.id, u.id, body.reason, details, now());
  return { status: 201, body: { ok: true } };
});

// ---------- Admin (emails listed in ADMIN_EMAILS) ----------
route('GET', '/api/admin/stats', (req) => {
  requireAdmin(req);
  const n = (sql, ...a) => db.prepare(sql).get(...a).c;
  const month = now() - 30 * DAY;
  return {
    users: n('SELECT COUNT(*) c FROM users'),
    suspended_users: n('SELECT COUNT(*) c FROM users WHERE suspended = 1'),
    live_listings: n('SELECT COUNT(*) c FROM listings WHERE removed = 0 AND paid_until > ?', now()),
    test_listings: n('SELECT COUNT(*) c FROM listings WHERE is_test = 1'),
    all_listings: n('SELECT COUNT(*) c FROM listings WHERE removed IN (0, 2)'),
    open_reports: n("SELECT COUNT(*) c FROM reports WHERE status = 'open'"),
    enquiries_30d: n('SELECT COUNT(*) c FROM enquiries WHERE created_at > ?', month),
    revenue_total_pence: n('SELECT COALESCE(SUM(amount_pence),0) c FROM payments'),
    revenue_30d_pence: n('SELECT COALESCE(SUM(amount_pence),0) c FROM payments WHERE created_at > ?', month),
    traffic: trafficStats(),
  };
});
function trafficStats() {
  const dayStr = (back) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);
  const range = (back) => db.prepare('SELECT COUNT(*) v, COALESCE(SUM(views),0) p FROM visits WHERE day >= ?').get(dayStr(back));
  const daily = db.prepare('SELECT day, COUNT(*) v, SUM(views) p FROM visits WHERE day >= ? GROUP BY day').all(dayStr(13));
  const byDay = Object.fromEntries(daily.map((d) => [d.day, d]));
  const t = range(0), w = range(6), m = range(29);
  return {
    today: { visitors: t.v, views: t.p }, week: { visitors: w.v, views: w.p }, month: { visitors: m.v, views: m.p },
    sources: db.prepare(`SELECT CASE WHEN source = '' THEN 'untracked' ELSE source END s, SUM(day >= ?) week, COUNT(*) month FROM visits WHERE day >= ? GROUP BY s ORDER BY month DESC, week DESC LIMIT 15`).all(dayStr(6), dayStr(29)),
    days: Array.from({ length: 14 }, (_, i) => { const d = dayStr(13 - i); return { day: d, visitors: byDay[d] ? byDay[d].v : 0 }; }),
  };
}

// Admin-only: clearly labelled test listings so the site can be demonstrated. They cannot receive enquiries,
// are kept out of Google, the sitemap and email alerts, expire after one listing period, and can all be deleted at once.
const TEST_LISTINGS = [
  ['sale', 185000, 'Terraced', 3, 1, 'Leicester', 'LE1', 52.6369, -1.1398],
  ['rent', 750, 'Flat', 2, 1, 'Leeds', 'LS1', 53.8008, -1.5491],
  ['sale', 265000, 'Semi-detached', 3, 2, 'Manchester', 'M1', 53.4808, -2.2426],
  ['rent', 1850, 'Flat', 1, 1, 'London', 'E1', 51.5154, -0.0721],
  ['sale', 320000, 'Detached', 4, 2, 'Birmingham', 'B1', 52.4862, -1.8904],
  ['rent', 1200, 'Terraced', 2, 1, 'Bristol', 'BS1', 51.4545, -2.5879],
  ['sale', 295000, 'Cottage', 2, 1, 'York', 'YO1', 53.9600, -1.0873],
  ['rent', 850, 'Semi-detached', 3, 1, 'Sheffield', 'S1', 53.3811, -1.4701],
  ['sale', 210000, 'Bungalow', 2, 1, 'Nottingham', 'NG1', 52.9548, -1.1581],
  ['rent', 950, 'Flat', 2, 2, 'Liverpool', 'L1', 53.4084, -2.9916],
];
// Each test listing gets a drawn illustration clearly marked "SAMPLE IMAGE" (public/test-images), never a real property photo.
const testImage = (i) => JSON.stringify([`/test-images/test-${i + 1}.jpg`]);
// Test listings made before the images existed get theirs added on start-up.
TEST_LISTINGS.forEach((row, i) => db.prepare("UPDATE listings SET images = ? WHERE is_test = 1 AND images = '[]' AND city = ?").run(testImage(i), row[5]));
route('POST', '/api/admin/test-listings', (req) => {
  const admin = requireAdmin(req);
  const t = now(); const until = t + LISTING_DAYS * DAY;
  const ins = db.prepare(`INSERT INTO listings (user_id,title,description,listing_type,price,property_type,bedrooms,bathrooms,address,city,postcode,images,paid_until,created_at,published_at,lat,lng,is_test)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`);
  db.prepare('DELETE FROM listings WHERE is_test = 1').run(); // pressing the button again replaces the set rather than doubling it
  TEST_LISTINGS.forEach(([type, price, ptype, beds, baths, city, pc, lat, lng], i) => {
    const title = `TEST LISTING – ${beds} bed ${ptype.toLowerCase()} ${type === 'sale' ? 'for sale' : 'to rent'}`;
    const desc = 'This is a test listing, used to show how HomePost works. It is not a real property and is not for sale or rent. Messages are turned off for this listing.';
    ins.run(admin.id, title, desc, type, price, ptype, beds, baths, 'Test listing – not a real address', city, pc, testImage(i), until, t + i, t + i, lat, lng);
  });
  audit(admin, 'add_test_listings', `${TEST_LISTINGS.length} test listings`);
  return { ok: true, added: TEST_LISTINGS.length };
});
route('DELETE', '/api/admin/test-listings', (req) => {
  const admin = requireAdmin(req);
  const r = db.prepare('DELETE FROM listings WHERE is_test = 1').run();
  audit(admin, 'delete_test_listings', `${r.changes} test listings`);
  return { ok: true, deleted: r.changes };
});

function adminListingRow(r) {
  const o = publicListing(r, { includeStatus: true });
  return { id: o.id, title: o.title, city: o.city, postcode: o.postcode, price: o.price, listing_type: o.listing_type, status: o.status, paid_until: o.paid_until, featured: o.featured, created_at: o.created_at,
    seller_name: r.seller_name, seller_email: r.seller_email, open_reports: r.open_reports };
}
route('GET', '/api/admin/listings', (req, res, p, body, q) => {
  requireAdmin(req);
  const where = ['l.removed IN (0, 2)']; const args = [];
  const term = (q.get('q') || '').trim().slice(0, 60).replace(/[%_\\]/g, '');
  if (term) { where.push('(l.title LIKE ? OR l.city LIKE ? OR l.postcode LIKE ? OR u.email LIKE ?)'); const like = `%${term}%`; args.push(like, like, like, like); }
  if (q.get('reported') === '1') where.push("EXISTS (SELECT 1 FROM reports r WHERE r.listing_id = l.id AND r.status = 'open')");
  const rows = db.prepare(
    `SELECT l.*, u.name seller_name, u.email seller_email, (SELECT COUNT(*) FROM reports r WHERE r.listing_id = l.id AND r.status = 'open') open_reports
     FROM listings l JOIN users u ON u.id = l.user_id WHERE ${where.join(' AND ')} ORDER BY l.created_at DESC LIMIT 100`
  ).all(...args);
  return { listings: rows.map(adminListingRow) };
});

function removeListing(admin, l, reason) {
  db.prepare('UPDATE listings SET removed = 2 WHERE id = ?').run(l.id);
  db.prepare("UPDATE reports SET status = 'resolved', resolution = 'listing removed' WHERE listing_id = ? AND status = 'open'").run(l.id);
  const seller = db.prepare('SELECT name, email FROM users WHERE id = ?').get(l.user_id);
  if (seller) mail.send('listingRemoved', seller.email, { seller, listing: l, reason });
  audit(admin, 'remove_listing', `listing #${l.id} "${l.title}"`, reason);
}
route('POST', '/api/admin/listings/:id/remove', (req, res, p, body) => {
  const admin = requireAdmin(req);
  const l = db.prepare('SELECT * FROM listings WHERE id = ? AND removed = 0').get(Number(p.id));
  if (!l) throw new HttpError(404, 'Listing not found or already removed');
  removeListing(admin, l, str(body.reason, 300, 'Reason', { required: false }));
  return { ok: true };
});
// Admin-only: publish an unpaid or expired listing for one listing period at no charge (e.g. founding listings).
route('POST', '/api/admin/listings/:id/publish-free', (req, res, p) => {
  const admin = requireAdmin(req);
  const l = db.prepare('SELECT * FROM listings WHERE id = ? AND removed = 0').get(Number(p.id));
  if (!l) throw new HttpError(404, 'Listing not found');
  if (l.paid_until > now()) throw new HttpError(400, 'This listing is already live');
  const until = now() + LISTING_DAYS * DAY;
  db.prepare('UPDATE listings SET paid_until = ?, published_at = CASE WHEN published_at = 0 THEN ? ELSE published_at END WHERE id = ?').run(until, now(), l.id);
  db.prepare('INSERT INTO payments (listing_id, user_id, amount_pence, provider, reference, kind, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(l.id, l.user_id, 0, 'admin-free', 'free_' + crypto.randomBytes(6).toString('hex'), 'listing', now());
  audit(admin, 'publish_free', `listing #${l.id} "${l.title}"`);
  return { ok: true, until };
});
route('POST', '/api/admin/listings/:id/restore', (req, res, p) => {
  const admin = requireAdmin(req);
  const l = db.prepare('SELECT * FROM listings WHERE id = ? AND removed = 2').get(Number(p.id));
  if (!l) throw new HttpError(404, 'Listing not found');
  db.prepare('UPDATE listings SET removed = 0 WHERE id = ?').run(l.id);
  audit(admin, 'restore_listing', `listing #${l.id} "${l.title}"`);
  return { ok: true };
});

route('GET', '/api/admin/reports', (req, res, p, body, q) => {
  requireAdmin(req);
  const status = q.get('status') === 'resolved' ? 'resolved' : 'open';
  const rows = db.prepare(
    `SELECT r.*, l.title, l.removed, l.city, rp.name reporter_name, rp.email reporter_email, s.name seller_name, s.email seller_email
     FROM reports r JOIN listings l ON l.id = r.listing_id JOIN users rp ON rp.id = r.reporter_id JOIN users s ON s.id = l.user_id
     WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 100`
  ).all(status);
  return { reports: rows.map((r) => ({ id: r.id, listing_id: r.listing_id, title: r.title, city: r.city, listing_removed: r.removed !== 0, reason: r.reason, details: r.details, status: r.status, resolution: r.resolution, created_at: r.created_at, reporter_name: r.reporter_name, reporter_email: r.reporter_email, seller_name: r.seller_name, seller_email: r.seller_email })) };
});
route('POST', '/api/admin/reports/:id/resolve', (req, res, p, body) => {
  const admin = requireAdmin(req);
  const r = db.prepare("SELECT * FROM reports WHERE id = ? AND status = 'open'").get(Number(p.id));
  if (!r) throw new HttpError(404, 'Report not found');
  if (body.action === 'remove') {
    const l = db.prepare('SELECT * FROM listings WHERE id = ? AND removed = 0').get(r.listing_id);
    if (l) removeListing(admin, l, str(body.reason, 300, 'Reason', { required: false }) || r.reason);
    else db.prepare("UPDATE reports SET status = 'resolved', resolution = 'listing removed' WHERE id = ?").run(r.id);
  } else if (body.action === 'dismiss') {
    db.prepare("UPDATE reports SET status = 'resolved', resolution = 'dismissed' WHERE id = ?").run(r.id);
    audit(admin, 'dismiss_report', `report #${r.id} on listing #${r.listing_id}`);
  } else throw new HttpError(400, 'Choose dismiss or remove');
  return { ok: true };
});

route('GET', '/api/admin/users', (req, res, p, body, q) => {
  requireAdmin(req);
  const term = (q.get('q') || '').trim().slice(0, 60).replace(/[%_\\]/g, '');
  const like = `%${term}%`;
  const rows = db.prepare(
    `SELECT u.id, u.name, u.email, u.created_at, u.suspended,
       (SELECT COUNT(*) FROM listings l WHERE l.user_id = u.id AND l.removed IN (0, 2)) listings
     FROM users u WHERE (? = '' OR u.name LIKE ? OR u.email LIKE ?) ORDER BY u.created_at DESC LIMIT 100`
  ).all(term, like, like);
  return { users: rows.map((u) => ({ ...u, suspended: !!u.suspended, is_admin: isAdmin(u.email) })) };
});
route('POST', '/api/admin/users/:id/suspend', (req, res, p, body) => {
  const admin = requireAdmin(req);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(p.id));
  if (!u) throw new HttpError(404, 'User not found');
  if (isAdmin(u.email)) throw new HttpError(400, "You can't suspend an admin");
  db.prepare('UPDATE users SET suspended = 1 WHERE id = ?').run(u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  db.prepare('UPDATE listings SET removed = 4 WHERE user_id = ? AND removed = 0').run(u.id); // hidden while suspended
  audit(admin, 'suspend_user', `user #${u.id} ${u.email}`, str(body.reason, 300, 'Reason', { required: false }));
  return { ok: true };
});
route('POST', '/api/admin/users/:id/unsuspend', (req, res, p) => {
  const admin = requireAdmin(req);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(p.id));
  if (!u) throw new HttpError(404, 'User not found');
  db.prepare('UPDATE users SET suspended = 0 WHERE id = ?').run(u.id);
  db.prepare('UPDATE listings SET removed = 0 WHERE user_id = ? AND removed = 4').run(u.id);
  audit(admin, 'unsuspend_user', `user #${u.id} ${u.email}`);
  return { ok: true };
});
route('GET', '/api/admin/audit', (req) => {
  requireAdmin(req);
  return { entries: db.prepare('SELECT admin_email, action, target, note, created_at FROM audit_log ORDER BY id DESC LIMIT 50').all() };
});

// Background jobs: expiry reminders and saved-search alerts.
async function runAlerts() {
  const searches = db.prepare('SELECT s.*, u.name, u.email FROM saved_searches s JOIN users u ON u.id = s.user_id').all();
  for (const s of searches) {
    const params = JSON.parse(s.params);
    const radius = parseRadius((k) => params[k] || null);
    const center = radius && params.location ? await geo.geocodePlace(params.location) : null;
    const { where, args } = buildSearch((k) => (center && k === 'location' ? null : params[k] || null));
    let rows = db.prepare(
      `SELECT l.* FROM listings l WHERE ${where.join(' AND ')} AND l.published_at > ? AND l.user_id != ? AND l.is_test = 0 ORDER BY l.published_at DESC LIMIT 100`
    ).all(...args, s.last_checked, s.user_id);
    if (center) rows = rows.filter((l) => l.lat != null && geo.miles(center.lat, center.lng, l.lat, l.lng) <= radius);
    rows = rows.slice(0, 10);
    db.prepare('UPDATE saved_searches SET last_checked = ? WHERE id = ?').run(now(), s.id);
    if (rows.length) mail.send('searchAlert', s.email, { user: { name: s.name }, label: s.label, listings: rows });
  }
}
function runReminders() {
  const soon = db.prepare(
    `SELECT l.*, u.name seller_name, u.email seller_email FROM listings l JOIN users u ON u.id = l.user_id
     WHERE l.removed = 0 AND l.is_test = 0 AND l.paid_until > ? AND l.paid_until < ? AND l.reminded_for != l.paid_until`
  ).all(now(), now() + 3 * DAY);
  for (const l of soon) {
    db.prepare('UPDATE listings SET reminded_for = paid_until WHERE id = ?').run(l.id);
    mail.send('expiring', l.seller_email, { seller: { name: l.seller_name }, listing: l });
  }
}
async function runJobs() { try { await runAlerts(); runReminders(); } catch (e) { console.error('job error', e); } }

route('GET', '/api/my/favourites', (req) => {
  const u = requireUser(req);
  const rows = db.prepare(
    `SELECT l.*, s.name seller_name FROM favourites f JOIN listings l ON l.id = f.listing_id JOIN users s ON s.id = l.user_id
     WHERE f.user_id = ? AND l.removed = 0 AND l.paid_until > ?`
  ).all(u.id, now());
  return { listings: rows.map((r) => publicListing(r)) };
});
route('POST', '/api/listings/:id/favourite', (req, res, p) => {
  const u = requireUser(req);
  const l = db.prepare('SELECT id FROM listings WHERE id = ? AND removed = 0 AND paid_until > ?').get(Number(p.id), now());
  if (!l) throw new HttpError(404, 'Listing not found');
  db.prepare('INSERT OR IGNORE INTO favourites (user_id, listing_id) VALUES (?,?)').run(u.id, l.id);
  return { ok: true };
});
route('DELETE', '/api/listings/:id/favourite', (req, res, p) => {
  const u = requireUser(req);
  db.prepare('DELETE FROM favourites WHERE user_id = ? AND listing_id = ?').run(u.id, Number(p.id));
  return { ok: true };
});

// ---------- server ----------
function readRaw(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1024 * 1024) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filePath, extraHeaders = {}) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ...extraHeaders });
    fs.createReadStream(filePath).pipe(res);
  });
}
// ---------- search-engine pages ----------
// Every page address returns the same app shell, but with its own title, description, social-share tags,
// structured data and (for listings) real readable content, so search engines and link previews work.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slugify = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const listingPathOf = (l) => `/listing/${l.id}${slugify(l.title) ? '/' + slugify(l.title) : ''}`;
const absUrl = (u) => (/^https?:\/\//.test(u) ? u : BASE_URL + u);
const PRIVATE_PAGES = new Set(['login', 'signup', 'dashboard', 'saved', 'listing-form', 'pay', 'feature', 'admin']);
const SITE_DESC = 'Browse homes for sale and to rent across the UK. Free for buyers and renters; sellers pay a small fee per listing. Message sellers directly.';

function pageInfo(url) {
  const parts = url.pathname.split('/').filter(Boolean);
  const info = { status: 200, title: 'HomePost – Find your next home', desc: SITE_DESC, robots: 'index,follow', canonical: BASE_URL + '/', image: null, ld: null, body: '' };
  if (!parts.length) {
    info.body = '<h1>Find your next home</h1><p>' + esc(SITE_DESC) + '</p>';
    return info;
  }
  const top = parts[0];
  if (top === 'listing' && /^\d+$/.test(parts[1] || '')) {
    const l = db.prepare('SELECT l.*, u.name seller_name FROM listings l JOIN users u ON u.id = l.user_id WHERE l.id = ?').get(Number(parts[1]));
    if (!l || !isLive(l)) return { ...info, status: 404, robots: 'noindex,nofollow', title: 'Property not available – HomePost', canonical: null, body: '<h1>This property is no longer available</h1>' };
    const pl = publicListing(l);
    const price = '£' + pl.price.toLocaleString('en-GB') + (pl.listing_type === 'rent' ? ' pcm' : '');
    const kind = pl.listing_type === 'sale' ? 'for sale' : 'to rent';
    info.redirect = listingPathOf(pl);
    info.canonical = BASE_URL + info.redirect;
    info.title = `${pl.title} – ${price} | HomePost`;
    info.desc = `${pl.property_type === ROOM_TYPE ? 'Room in a house share' : pl.bedrooms + ' bed ' + pl.property_type.toLowerCase()} ${kind} in ${pl.city}, ${pl.postcode}, ${price}. ${pl.description.replace(/\s+/g, ' ').slice(0, 110)}`.slice(0, 200);
    info.image = pl.images[0] ? absUrl(pl.images[0]) : null;
    info.type = 'article';
    info.ld = {
      '@context': 'https://schema.org', '@type': 'RealEstateListing', name: pl.title, description: pl.description, url: info.canonical,
      datePosted: new Date(pl.created_at).toISOString(), ...(info.image ? { image: pl.images.map(absUrl) } : {}),
      offers: { '@type': 'Offer', price: pl.price, priceCurrency: 'GBP', availability: 'https://schema.org/InStock' },
      contentLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', streetAddress: pl.address, addressLocality: pl.city, postalCode: pl.postcode, addressCountry: 'GB' },
        ...(pl.lat != null ? { geo: { '@type': 'GeoCoordinates', latitude: pl.lat, longitude: pl.lng } } : {}) },
    };
    if (pl.is_test) { info.robots = 'noindex,nofollow'; info.ld = null; } // test listings stay out of search engines
    info.body = `<article><h1>${esc(pl.title)}</h1><p><strong>${esc(price)}</strong> · ${esc(pl.bedrooms)} bed · ${esc(pl.bathrooms)} bath · ${esc(pl.property_type)} ${esc(kind)}</p>`
      + `<p>${esc(pl.address)}, ${esc(pl.city)}, ${esc(pl.postcode)}</p><p>${esc(pl.description)}</p></article>`;
    return info;
  }
  if (top === 'search') {
    info.title = 'Properties for sale and to rent in the UK – HomePost';
    info.canonical = BASE_URL + '/search';
    if ([...url.searchParams.keys()].length) info.robots = 'noindex,follow'; // filtered result pages: don't index every combination
    return info;
  }
  if (top === 'sell') { info.title = 'Sell or let your property – HomePost'; info.desc = 'List your property on HomePost and reach buyers and renters directly, with no agent fees.'; info.canonical = BASE_URL + '/sell'; return info; }
  if (top === 'let-a-room') {
    info.title = freeLeft() > 0 ? 'Letting a room? List it free – HomePost' : 'Letting a room? – HomePost';
    info.desc = (freeLeft() > 0 ? 'List your first room free for 30 days' : 'List your room') + ', with no agent fees or commission. Plus a plain-English checklist for taking in a lodger in England.';
    info.canonical = BASE_URL + '/let-a-room';
    info.body = '<h1>Letting a room?</h1><p>' + esc(info.desc) + '</p><h2>' + esc(GUIDE.title) + '</h2><p>' + esc(GUIDE.intro) + '</p>'
      + GUIDE.sections.map(([t, ps]) => '<h3>' + esc(t) + '</h3>' + ps.map((p) => '<p>' + esc(p) + '</p>').join('')).join('') + '<p>' + esc(GUIDE.disclaimer) + '</p>';
    return info;
  }
  if (top === 'room-rent-calculator') {
    info.title = 'Room rent calculator – what could your room earn? | HomePost';
    info.desc = `The average UK room rent is £${GUIDE.average.rent} a month with bills included (SpareRoom, ${GUIDE.average.period}). See your yearly income and the Rent a Room tax-free amount.`;
    info.canonical = BASE_URL + '/room-rent-calculator';
    info.body = '<h1>Room rent calculator</h1><p>' + esc(info.desc) + '</p>';
    return info;
  }
  const LEGAL_TITLES = { terms: 'Terms of use', privacy: 'Privacy policy', cookies: 'Cookies' };
  if (LEGAL_TITLES[top]) { info.title = `${LEGAL_TITLES[top]} – HomePost`; info.desc = `${LEGAL_TITLES[top]} for HomePost.`; info.canonical = `${BASE_URL}/${top}`; return info; }
  if (PRIVATE_PAGES.has(top)) { info.robots = 'noindex,nofollow'; info.canonical = null; info.title = 'HomePost'; return info; }
  return { ...info, status: 404, robots: 'noindex,nofollow', title: 'Page not found – HomePost', canonical: null, body: '<h1>Page not found</h1>' };
}

// ---------- visit counting (no cookies, no IP stored) ----------
// A visitor is a one-way hash of IP + browser + a random salt that is kept only in memory and changes every day,
// so nobody can be recognised across days or looked up later. Bots and logged-in admins are not counted.
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|curl|wget|python|node-fetch|headless|monitor|uptime|lighthouse|go-http/i;
let visitSalt = { day: '', salt: '' };
// Where a visitor came from: a ?utm_source= tag on the link wins (e.g. homepostuk.co.uk/?utm_source=facebook_ad),
// then ad click ids, then the referring website. Only the site name is kept, never the full link.
const SOURCE_HOSTS = [[/(^|.)(facebook.com|fb.com|fb.me|messenger.com)$|com.facebook/, 'facebook'], [/instagram/, 'instagram'], [/tiktok/, 'tiktok'],
  [/(^|.)(t.co|twitter.com|x.com)$/, 'x'], [/linkedin|lnkd.in/, 'linkedin'], [/reddit/, 'reddit'], [/whatsapp|wa.me/, 'whatsapp'], [/youtube|youtu.be/, 'youtube'],
  [/pinterest/, 'pinterest'], [/nextdoor/, 'nextdoor'], [/^mail.|outlook.|mail.google|com.google.android.gm/, 'email'],
  [/(^|.)google.|com.google/, 'google'], [/(^|.)bing.com$/, 'bing'], [/duckduckgo/, 'duckduckgo'], [/yahoo./, 'yahoo'], [/ecosia/, 'ecosia']];
function visitSource(req, url) {
  const tag = String(url.searchParams.get('utm_source') || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  if (tag) return tag;
  if (url.searchParams.has('gclid')) return 'google_ad';
  if (url.searchParams.has('fbclid')) return 'facebook';
  let host = '';
  try { host = new URL(String(req.headers.referer || '')).hostname.toLowerCase().replace(/^www./, ''); } catch { return 'direct'; }
  if (!host || host === new URL(BASE_URL).hostname.replace(/^www./, '') || host === 'localhost') return 'direct';
  for (const [re, name] of SOURCE_HOSTS) if (re.test(host)) return name;
  return host.slice(0, 60);
}
function recordVisit(req, url, info) {
  try {
    if (req.method !== 'GET' || info.status !== 200 || url.pathname.startsWith('/admin')) return;
    const ua = String(req.headers['user-agent'] || '');
    if (!ua || BOT_RE.test(ua)) return;
    const u = currentUser(req); if (u && u.is_admin) return;
    const day = new Date().toISOString().slice(0, 10);
    if (visitSalt.day !== day) { visitSalt = { day, salt: crypto.randomBytes(16).toString('hex') }; db.prepare('DELETE FROM visits WHERE day < ?').run(new Date(Date.now() - 120 * DAY).toISOString().slice(0, 10)); }
    const vid = crypto.createHash('sha256').update(visitSalt.salt + '|' + clientIp(req) + '|' + ua).digest('hex').slice(0, 24);
    // A person's first known source of the day is kept; a later visit only replaces it if the first one was 'direct'.
    db.prepare("INSERT INTO visits (day, vid, views, source) VALUES (?,?,1,?) ON CONFLICT(day, vid) DO UPDATE SET views = views + 1, source = CASE WHEN source IN ('', 'direct') AND excluded.source <> 'direct' THEN excluded.source ELSE source END").run(day, vid, visitSource(req, url));
  } catch (e) { console.error('[visits]', e.message); }
}

function servePage(req, res, url) {
  const info = pageInfo(url);
  if (info.redirect && decodeURIComponent(url.pathname) !== info.redirect) { res.writeHead(301, { Location: info.redirect }); return res.end(); }
  recordVisit(req, url, info);
  let html;
  try { html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8'); } catch { throw new HttpError(500, 'Page unavailable'); }
  const og = (k, v) => `<meta property="${k}" content="${esc(v)}">`;
  if (!info.image) info.image = BASE_URL + '/og-image.png'; // default share preview (logo card) when a page has no photo
  const head = [
    `<meta name="description" content="${esc(info.desc)}">`, `<meta name="robots" content="${info.robots}">`,
    info.canonical && `<link rel="canonical" href="${esc(info.canonical)}">`,
    og('og:site_name', 'HomePost'), og('og:type', info.type || 'website'), og('og:title', info.title), og('og:description', info.desc),
    info.canonical && og('og:url', info.canonical), info.image && og('og:image', info.image),
    `<meta name="twitter:card" content="${info.image ? 'summary_large_image' : 'summary'}">`,
    info.ld && `<script type="application/ld+json">${JSON.stringify(info.ld).replace(/</g, '\\u003c')}</script>`,
  ].filter(Boolean).join('\n  ');
  html = html.replace(/<title>.*?<\/title>/, () => `<title>${esc(info.title)}</title>`)
    .replace('<!--SEO_HEAD-->', () => head).replace('<!--SEO_BODY-->', () => info.body);
  res.writeHead(info.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : html);
}

function sitemapXml() {
  const rows = db.prepare('SELECT id, title, created_at FROM listings WHERE removed = 0 AND is_test = 0 AND paid_until > ? ORDER BY id DESC LIMIT 45000').all(now());
  const u = (loc, mod) => `<url><loc>${esc(loc)}</loc>${mod ? `<lastmod>${new Date(mod).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`;
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + [u(BASE_URL + '/'), u(BASE_URL + '/search'), u(BASE_URL + '/sell'), u(BASE_URL + '/let-a-room'), u(BASE_URL + '/room-rent-calculator'), u(BASE_URL + '/terms'), u(BASE_URL + '/privacy'), u(BASE_URL + '/cookies'), ...rows.map((l) => u(BASE_URL + listingPathOf(l), l.created_at))].join('\n') + '\n</urlset>\n';
}

function safeJoin(base, rel) {
  const full = path.normalize(path.join(base, rel));
  return full.startsWith(base + path.sep) ? full : null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  if (SECURE) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  // Sends only the site's address (not the full URL) to other sites. Map providers such as OpenStreetMap require a Referer.
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (req.method === 'POST' && url.pathname === '/api/stripe/webhook') {
        // Stripe calls this server-to-server; authenticity is proven by the signature, not cookies/origin.
        const raw = await readRaw(req);
        if (!verifyStripeSignature(raw, req.headers['stripe-signature'])) throw new HttpError(400, 'Bad signature');
        const event = JSON.parse(raw);
        if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') fulfilCheckoutSession(event.data.object);
        return json(res, 200, { received: true });
      }
      if (!r) throw new HttpError(404, 'Not found');
      let body = {};
      if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
        // CSRF guard: only JSON requests, and same-origin when Origin is present
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked');
        if (req.method !== 'DELETE' && !(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Use application/json');
        body = await readBody(req);
      }
      const m = r.re.exec(url.pathname);
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      const out = await r.handler(req, res, params, body, url.searchParams);
      if (out && out.body !== undefined) return json(res, out.status || 200, out.body, out.headers || {});
      return json(res, 200, out);
    }
    if (url.pathname.startsWith('/uploads/')) {
      const f = safeJoin(UPLOAD_DIR, decodeURIComponent(url.pathname.slice('/uploads/'.length)));
      if (!f) throw new HttpError(404, 'Not found');
      return serveFile(res, f, { 'Cache-Control': 'public, max-age=86400' });
    }
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nDisallow: /api/\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
    }
    if (url.pathname === '/sitemap.xml') {
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(sitemapXml());
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname !== '/index.html' && !path.extname(url.pathname)) {
      return servePage(req, res, url);
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const f = safeJoin(PUBLIC_DIR, rel);
    if (!f) throw new HttpError(404, 'Not found');
    return serveFile(res, f);
  } catch (e) {
    if (e instanceof HttpError) return json(res, e.status, { error: e.message });
    console.error(e);
    return json(res, 500, { error: 'Something went wrong' });
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`HomePost running at http://localhost:${PORT}`));
  setTimeout(() => geo.backfill().catch(() => {}), 2000);
  setInterval(runJobs, 10 * 60 * 1000); // saved-search alerts + expiry reminders
  setTimeout(runJobs, 30 * 1000);
}
module.exports = { server, runJobs };
