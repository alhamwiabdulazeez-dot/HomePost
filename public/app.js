'use strict';
// HomePost front-end: SPA with clean URLs (History API). All dynamic text is set via textContent (no innerHTML) to avoid XSS.
const app = document.getElementById('app');
const nav = document.getElementById('nav');
let me = null;
let config = { fee_pence: 999, days: 30, property_types: [] };

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const gbp = (n) => '£' + Number(n).toLocaleString('en-GB');
const fee = () => '£' + (config.fee_pence / 100).toFixed(2);
const fmtDate = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function priceText(l) { return l.listing_type === 'rent' ? [gbp(l.price), h('small', {}, ' pcm')] : gbp(l.price); }
function houseIcon() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M12 3 2 12h3v9h6v-6h2v6h6v-9h3z'); p.setAttribute('fill', 'currentColor');
  s.setAttribute('class', 'ph-icon'); s.append(p); return s;
}
// light/dark mode toggle (choice is remembered)
const themeBtn = document.getElementById('theme');
function paintTheme() { themeBtn.textContent = document.documentElement.getAttribute('data-theme') === 'dark' ? '☀' : '☾'; }
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next); localStorage.setItem('hp_theme', next); paintTheme();
});
paintTheme();
let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}
async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(url, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || 'Request failed'); e.status = r.status; throw e; }
  return data;
}
// Native DOM methods turn `false`/`null` into the text "false"/"null", so drop empty values first.
const clean = (nodes) => nodes.flat().filter((n) => n !== false && n != null);
function show(...nodes) { app.replaceChildren(...clean(nodes)); window.scrollTo(0, 0); }
function errBox(msg) { return h('div', { class: 'error', role: 'alert' }, msg); }
// ---------- routing (clean URLs) ----------
const slugify = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const listingPath = (l) => '/listing/' + l.id +(slugify(l.title) ? '/' + slugify(l.title) : '');
function navigate(path) { history.pushState(null, '', path); router(); }
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest && e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (!href || href[0] !== '/' || href[1] === '/' || /^\/(api|uploads)\b/.test(href)) return;
  e.preventDefault(); navigate(href);
});
function needLogin(next) { sessionStorage.setItem('hp_next', next); navigate('/login'); }

function renderNav() {
  nav.replaceChildren(...clean([
    h('a', { href: '/search' }, 'Buy / Rent'),
    h('a', { href: '/sell' }, 'Sell / Let'), h('a', { href: '/let-a-room' }, 'Let a room'), h('a', { href: '/room-rent-calculator' }, 'Rent calculator'),
    ...(me
      ? [me.is_admin && h('a', { href: '/admin' }, '🛡 Admin'), h('a', { href: '/saved' }, 'Saved'), h('a', { href: '/dashboard' }, me.name.split(' ')[0] + "'s account"),
         h('a', { href: '/', onclick: async (e) => { e.preventDefault(); await api('POST', '/api/logout', {}); me = null; renderNav(); navigate('/'); toast('Logged out'); } }, 'Log out')]
      : [h('a', { href: '/login' }, 'Log in'), h('a', { class: 'btn small', href: '/signup' }, 'Sign up')])
  ]));
}

function listingCard(l) {
  const thumb = h('div', { class: 'thumb' });
  let idx = 0;
  const img = l.images[0] ? h('img', { src: l.images[0], alt: '', loading: 'lazy' }) : houseIcon();
  thumb.append(img);
  if (l.images.length > 1) {
    // photo carousel: arrows stay inside the card link without navigating
    const dots = h('div', { class: 'dots' }, l.images.map((_, i) => h('i', { class: i === 0 ? 'on' : '' })));
    const step = (d) => (e) => {
      e.preventDefault(); e.stopPropagation();
      idx = (idx + d + l.images.length) % l.images.length; img.src = l.images[idx];
      [...dots.children].forEach((x, i) => x.classList.toggle('on', i === idx));
    };
    thumb.append(h('button', { class: 'car-btn prev', type: 'button', 'aria-label': 'Previous photo', onclick: step(-1) }, '‹'),
      h('button', { class: 'car-btn next', type: 'button', 'aria-label': 'Next photo', onclick: step(1) }, '›'), dots);
  }
  thumb.append(h('span', { class: 'badge ' + l.listing_type }, l.listing_type === 'sale' ? 'For sale' : 'To rent'),
    ...(l.featured ? [h('span', { class: 'badge feat' }, '★ Featured')] : []),
    ...(l.is_test ? [h('span', { class: 'badge test' }, 'Test listing')] : []),
    h('div', { class: 'tag-price' }, priceText(l)));
  return h('a', { class: 'card', href: listingPath(l) }, thumb,
    h('div', { class: 'body' },
      h('h3', {}, l.title),
      h('div', { class: 'meta' }, `${l.city}, ${l.postcode}`),
      h('div', { class: 'chips' }, h('span', {}, `${l.bedrooms} bed`), h('span', {}, `${l.bathrooms} bath`), h('span', {}, l.property_type), l.distance != null && h('span', { class: 'dist' }, `📍 ${l.distance} mi away`))));
}

// ---------- pages ----------
// Home page: why sellers should list here (only claims the site really delivers).
function sellBenefits() {
  const ffee = '£' + ((config.feature_fee_pence || 599) / 100).toFixed(2);
  const items = [
    ['£', 'No agent fees', `One flat ${fee()} per listing for ${config.days} days. No commission, no percentage of your sale price.`],
    ['✉', 'Enquiries come straight to you', 'Buyers and renters message you directly. You get each enquiry by email and in your dashboard, and you reply to them yourself.'],
    ['📍', 'Easy for people to find you', 'Your property shows in search, on the map and in “within X miles” searches, and buyers can ask for email alerts when new matches appear.'],
    ['★', 'Stay in control', `Edit or remove your listing whenever you like, and renew only if you want to. Want more attention? An optional Featured boost (${ffee} for ${config.feature_days || 7} days) puts you at the top.`],
  ];
  return h('section', { class: 'benefits' }, h('h2', {}, 'Why sell or let on HomePost'),
    h('div', { class: 'benefit-grid' }, items.map(([icon, title, text]) => h('div', { class: 'benefit' }, h('span', { class: 'bicon', 'aria-hidden': 'true' }, icon), h('h3', {}, title), h('p', {}, text)))));
}

function howItWorks() {
  const cols = [
    ['Buying or renting', [
      ['Search', 'Enter a town, city or postcode, or browse the map. Filter by price, bedrooms and distance.'],
      ['Save what you like', 'Save properties and searches, and get email alerts when new matches appear.'],
      ['Message the seller', 'Contact them directly through the listing. No fees for you, ever.']]],
    ['Selling or letting', [
      ['Create your listing', 'Add photos, a description, price and location.'],
      freeNow() ? ['Publish free', `Your first listing is free for ${config.days} days, then ${fee()} per ${config.days} days if you renew. No commission.`]
        : ['Pay once to publish', `${fee()} for ${config.days} days, paid securely by card. No commission.`],
      ['Get enquiries', 'Buyers and renters message you directly. You reply to them yourself.']]],
  ];
  return h('section', { class: 'how' }, h('h2', {}, 'How it works'),
    h('div', { class: 'how-grid' }, cols.map(([title, steps]) => h('div', { class: 'how-col' }, h('h3', {}, title),
      h('ol', {}, steps.map(([t, d], i) => h('li', {}, h('span', { class: 'bicon', 'aria-hidden': 'true' }, String(i + 1)), h('div', {}, h('b', {}, t), h('p', {}, d)))))))));
}

async function pageHome() {
  let type = 'sale';
  const loc = h('input', { type: 'text', placeholder: 'Town, city or postcode', 'aria-label': 'Location' });
  const tabs = h('div', { class: 'tabs' });
  const draw = () => tabs.replaceChildren(
    h('button', { type: 'button', class: type === 'sale' ? 'on' : '', onclick: () => { type = 'sale'; draw(); } }, 'Buy'),
    h('button', { type: 'button', class: type === 'rent' ? 'on' : '', onclick: () => { type = 'rent'; draw(); } }, 'Rent'));
  draw();
  const form = h('form', { class: 'searchbar', onsubmit: (e) => { e.preventDefault(); navigate(`/search?type=${type}&location=${encodeURIComponent(loc.value.trim())}`); } },
    loc, h('button', { class: 'btn', type: 'submit' }, 'Search properties'));
  const featured = h('div', { class: 'grid' });
  const star = h('div');
  show(
    h('section', { class: 'hero' }, h('h1', {}, 'Find your ', h('em', {}, 'next home')), h('p', {}, 'Browse homes for sale and to rent across the UK, free for buyers and renters.'), tabs, form,
      h('div', { class: 'stats' }, h('div', {}, h('b', {}, 'Free'), 'for buyers & renters'), h('div', {}, h('b', {}, 'Direct'), 'message the seller'), h('div', {}, h('b', {}, fee()), `per listing / ${config.days} days`))),
    star, h('h2', {}, 'Latest properties'), featured,
    howItWorks(),
    sellBenefits(),
    h('div', { class: 'sellcta' }, h('div', {}, h('h3', {}, 'Selling or letting a property?'), h('p', {}, `List it on HomePost for ${fee()} per listing, per ${config.days} days. Reach buyers directly and pay no agent fees.`)),
      h('a', { class: 'btn', href: '/sell' }, 'Post a property')));
  try {
    api('GET', '/api/listings?featured=1').then((f) => { if (f.listings.length) star.replaceChildren(h('h2', {}, '★ Featured properties'), h('div', { class: 'grid' }, f.listings.slice(0, 4).map(listingCard))); }).catch(() => {});
    const d = await api('GET', '/api/listings?sort=newest');
    featured.replaceChildren(...(d.listings.length ? d.listings.slice(0, 8).map(listingCard) : [h('p', { class: 'empty' }, 'No properties yet. Be the first to post one!')]));
  } catch (e) { featured.replaceChildren(errBox(e.message)); }
}

async function pageSearch(q) {
  const state = {
    type: q.get('type') || '', location: q.get('location') || '', min_price: q.get('min_price') || '', max_price: q.get('max_price') || '',
    min_beds: q.get('min_beds') || '', property_type: q.get('property_type') || '', page: q.get('page') || '1', view: q.get('view') || '',
    radius: q.get('radius') || '', lat: q.get('lat') || '', lng: q.get('lng') || '',
  };
  state.sort = q.get('sort') || (state.radius ? 'nearest' : 'newest');
  const nearMe = !!(state.lat && state.lng);
  const saveSearch = async () => {
    if (!me) return needLogin(location.pathname + location.search);
    if (nearMe) return toast('To save this search, type a town or postcode instead of using “Near me”.');
    const params = {}; for (const k of ['type', 'location', 'radius', 'min_price', 'max_price', 'min_beds', 'property_type']) if (state[k]) params[k] = state[k];
    try { const r = await api('POST', '/api/saved-searches', { params }); toast(`Saved: “${r.label}”. We'll email you new matches.`); } catch (e) { toast(e.message); }
  };
  const go = (patch) => {
    const s = { ...state, page: '1', ...patch };
    const p = new URLSearchParams(); for (const [k, v] of Object.entries(s)) if (v) p.set(k, v);
    navigate('/search?' + p.toString());
  };
  const sel = (name, opts) => h('select', { name }, opts.map(([v, t]) => h('option', { value: v, selected: state[name] === v }, t)));
  const loc = h('input', { name: 'location', value: nearMe ? '' : state.location, placeholder: nearMe ? 'Using your location' : 'Town, city or postcode' });
  const radius = sel('radius', [['', 'This area only'], ['1', 'Within 1 mile'], ['3', 'Within 3 miles'], ['5', 'Within 5 miles'], ['10', 'Within 10 miles'], ['20', 'Within 20 miles'], ['50', 'Within 50 miles']]);
  const nearBtn = h('button', { class: 'btn secondary', type: 'button', style: 'width:100%;margin-top:8px', onclick: () => {
    if (!navigator.geolocation) return toast('Your browser can’t share your location');
    nearBtn.disabled = true; nearBtn.textContent = 'Finding you…';
    navigator.geolocation.getCurrentPosition(
      (pos) => go({ location: '', lat: pos.coords.latitude.toFixed(3), lng: pos.coords.longitude.toFixed(3), radius: radius.value || '5', sort: 'nearest' }),
      () => { nearBtn.disabled = false; nearBtn.textContent = '📍 Near me'; toast('We couldn’t get your location. Check your browser’s location permission.'); },
      { timeout: 10000, maximumAge: 300000 });
  } }, '📍 Near me');
  const minP = h('input', { name: 'min_price', type: 'number', min: 0, placeholder: 'Min £', value: state.min_price });
  const maxP = h('input', { name: 'max_price', type: 'number', min: 0, placeholder: 'Max £', value: state.max_price });
  const type = sel('type', [['', 'Buy or rent'], ['sale', 'For sale'], ['rent', 'To rent']]);
  const beds = sel('min_beds', [['', 'Any'], ['1', '1+'], ['2', '2+'], ['3', '3+'], ['4', '4+'], ['5', '5+']]);
  const ptype = sel('property_type', [['', 'Any'], ...config.property_types.map((t) => [t, t])]);
  const filters = h('form', { class: 'panel filters', onsubmit: (e) => { e.preventDefault(); go({ type: type.value, location: loc.value.trim(), radius: radius.value, lat: loc.value.trim() ? '' : state.lat, lng: loc.value.trim() ? '' : state.lng, min_price: minP.value, max_price: maxP.value, min_beds: beds.value, property_type: ptype.value }); } },
    h('label', {}, 'Location'), loc, h('label', {}, 'Distance'), radius, nearBtn, h('label', {}, 'Type'), type, h('label', {}, 'Price'), h('div', { class: 'row' }, minP, maxP),
    h('label', {}, 'Bedrooms'), beds, h('label', {}, 'Property type'), ptype, h('button', { class: 'btn', type: 'submit' }, 'Update results'),
    h('button', { class: 'btn secondary', type: 'button', style: 'width:100%', onclick: saveSearch }, '🔔 Email me new matches'));
  const results = h('div', {}, h('p', { class: 'empty' }, 'Loading…'));
  show(h('div', { class: 'layout' }, filters, results));
  try {
    const p = new URLSearchParams(); for (const [k, v] of Object.entries(state)) if (v) p.set(k, v);
    const isMap = state.view === 'map';
    if (isMap) p.set('map', '1');
    const d = await api('GET', '/api/listings?' + p.toString());
    const pages = isMap ? 1 : Math.max(1, Math.ceil(d.total / d.per_page));
    const sort = sel('sort', [...(d.center ? [['nearest', 'Nearest first']] : []), ['newest', 'Newest first'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low']]);
    sort.addEventListener('change', () => go({ sort: sort.value }));
    const viewToggle = h('div', { class: 'tabs viewtoggle' },
      h('button', { type: 'button', class: isMap ? '' : 'on', onclick: () => go({ view: '' }) }, '☰ List'),
      h('button', { type: 'button', class: isMap ? 'on' : '', onclick: () => go({ view: 'map' }) }, '📍 Map'));
    const count = isMap ? d.listings.length : d.total;
    const mapBox = isMap ? h('div', { class: 'mapbox' }) : null;
    results.replaceChildren(...clean([
      h('div', { class: 'resulthead' }, h('strong', {}, `${count} propert${count === 1 ? 'y' : 'ies'} ${d.center ? `within ${d.radius} mile${d.radius === 1 ? '' : 's'} of ${d.center.label}` : isMap ? 'on the map' : 'found'}`), h('div', { class: 'row', style: 'align-items:center;justify-content:flex-end' }, viewToggle, !isMap && sort)),
      isMap ? mapBox : (d.listings.length ? h('div', { class: 'grid' }, d.listings.map(listingCard)) : h('p', { class: 'empty' }, 'No matching properties. Try widening your search.')),
      pages > 1 && h('div', { class: 'pager' },
        h('button', { class: 'btn secondary small', disabled: d.page <= 1, onclick: () => go({ page: String(d.page - 1) }) }, '← Prev'),
        `Page ${d.page} of ${pages}`,
        h('button', { class: 'btn secondary small', disabled: d.page >= pages, onclick: () => go({ page: String(d.page + 1) }) }, 'Next →'))]));
    if (isMap) drawMap(mapBox, d.listings, d.center, d.radius);
  } catch (e) { results.replaceChildren(errBox(e.message)); }
}

// Map view: Leaflet + OpenStreetMap tiles, loaded only when the map is opened.
let leafletPromise;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (!leafletPromise) leafletPromise = new Promise((resolve, reject) => {
    const css = h('link', { rel: 'stylesheet', href: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', integrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', crossorigin: '' });
    const js = h('script', { src: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', integrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=', crossorigin: '' });
    js.onload = resolve; js.onerror = () => { leafletPromise = null; reject(new Error('Could not load the map')); };
    document.head.append(css, js);
  });
  return leafletPromise;
}
// Map tiles come from the server setting MAP_TILE_URL (production provider); OpenStreetMap is the fallback.
const tileLayer = () => (config.map_tiles
  ? L.tileLayer(config.map_tiles, { maxZoom: 18, attribution: config.map_attribution || '© OpenStreetMap contributors' })
  : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap contributors' }));
// Small map on a listing page. The box must be in the page before Leaflet measures it, so wait a tick.
async function drawSingleMap(box, l) {
  try {
    await loadLeaflet();
    await new Promise((r) => setTimeout(r, 0));
    if (!box.isConnected) return; // user navigated away
    const map = L.map(box, { scrollWheelZoom: false }).setView([l.lat, l.lng], 15);
    tileLayer().addTo(map);
    L.marker([l.lat, l.lng], { icon: L.divIcon({ html: h('div', { class: 'pin' + (l.featured ? ' feat' : '') }, '⌂ ' + l.postcode), className: 'pin-wrap', iconSize: null }) }).addTo(map);
  } catch { box.replaceChildren(h('p', { class: 'empty' }, 'Map unavailable right now.')); }
}
async function drawMap(box, listings, center, radius) {
  try {
    box.replaceChildren(h('p', { class: 'empty' }, 'Loading map…'));
    await loadLeaflet();
    box.replaceChildren();
    if (!listings.length && !center) { box.append(h('p', { class: 'empty' }, 'No mapped properties match your search yet.')); return; }
    const map = L.map(box, { scrollWheelZoom: false }).setView([54.0, -2.5], 6);
    tileLayer().addTo(map);
    const pts = [];
    for (const l of listings) {
      const label = l.price >= 1000000 ? '£' + (l.price / 1e6).toFixed(1).replace(/\.0$/, '') + 'm' : l.price >= 10000 ? '£' + Math.round(l.price / 1000) + 'k' : '£' + l.price.toLocaleString('en-GB');
      const pin = h('div', { class: 'pin' + (l.featured ? ' feat' : '') }, label + (l.listing_type === 'rent' ? ' pcm' : ''));
      const icon = L.divIcon({ html: pin, className: 'pin-wrap', iconSize: null });
      const popup = h('a', { class: 'mappop', href: listingPath(l) },
        l.image ? h('img', { src: l.image, alt: '' }) : null, h('strong', {}, l.title), h('span', {}, `${l.city} · ${l.bedrooms} bed`));
      L.marker([l.lat, l.lng], { icon }).addTo(map).bindPopup(popup);
      pts.push([l.lat, l.lng]);
    }
    if (center) { // radius search: show the search circle and the centre point
      const circle = L.circle([center.lat, center.lng], { radius: radius * 1609.34, color: '#c9a227', weight: 2, fillColor: '#c9a227', fillOpacity: 0.08 }).addTo(map);
      L.circleMarker([center.lat, center.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#0f1f3d', fillOpacity: 1 }).addTo(map).bindTooltip(center.label);
      map.fitBounds(circle.getBounds(), { padding: [20, 20] });
    } else map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 });
    map.on('focus', () => map.scrollWheelZoom.enable()); map.on('blur', () => map.scrollWheelZoom.disable());
  } catch (e) { box.replaceChildren(errBox(e.message + '. Check your internet connection and try again.')); }
}

async function pageListing(id) {
  show(h('p', { class: 'empty' }, 'Loading…'));
  let d;
  try { d = await api('GET', '/api/listings/' + id); } catch (e) { return show(errBox(e.message), h('a', { href: '/search' }, '← Back to search')); }
  const l = d.listing;
  const main = h('div', { class: 'main' }, l.images[0] ? h('img', { src: l.images[0], alt: l.title }) : houseIcon());
  const thumbs = h('div', { class: 'thumbs' });
  if (l.images.length > 1) l.images.forEach((src, i) => {
    const im = h('img', { src, alt: `Photo ${i + 1}`, class: i === 0 ? 'on' : '', onclick: () => { main.replaceChildren(h('img', { src, alt: l.title })); thumbs.querySelectorAll('img').forEach((x) => x.classList.remove('on')); im.classList.add('on'); } });
    thumbs.append(im);
  });
  let fav = d.favourited;
  const favBtn = h('button', { class: 'fav' + (fav ? ' on' : ''), type: 'button', onclick: async () => {
    if (!me) return needLogin(listingPath(l));
    try { await api(fav ? 'DELETE' : 'POST', `/api/listings/${l.id}/favourite`, fav ? undefined : {}); fav = !fav; favBtn.classList.toggle('on', fav); favBtn.textContent = fav ? '♥ Saved' : '♡ Save'; } catch (e) { toast(e.message); }
  } }, fav ? '♥ Saved' : '♡ Save');

  let side;
  if (l.is_test) {
    side = h('div', { class: 'panel sticky' }, h('h3', { style: 'margin-top:0' }, 'Test listing'), h('p', {}, 'This is a test listing, used to show how HomePost works. It is not a real property, so messages are turned off.'), h('a', { class: 'btn', href: '/search' }, 'Browse properties'));
  } else if (d.is_owner) {
    side = h('div', { class: 'panel sticky' }, h('h3', { style: 'margin-top:0' }, 'This is your listing'), h('p', {}, `Status: ${l.status}`), h('a', { class: 'btn', href: '/dashboard' }, 'Manage in dashboard'));
  } else if (!me) {
    side = h('div', { class: 'panel sticky' }, h('h3', { style: 'margin-top:0' }, 'Contact the seller'), h('p', { class: 'meta' }, 'Log in or create a free account to message the seller.'),
      h('button', { class: 'btn', onclick: () => needLogin(listingPath(l)) }, 'Log in to contact'));
  } else {
    const msg = h('textarea', { required: true, maxlength: 2000, value: `Hi, I'm interested in "${l.title}". Is it still available?` });
    const phone = h('input', { type: 'tel', value: me.phone || '', maxlength: 30 });
    const err = h('div');
    side = h('form', { class: 'panel sticky', onsubmit: async (e) => {
      e.preventDefault(); err.replaceChildren();
      try { await api('POST', `/api/listings/${l.id}/enquiries`, { message: msg.value, phone: phone.value }); side.replaceChildren(h('div', { class: 'notice' }, '✓ Message sent. The seller will get back to you.')); }
      catch (ex) { err.replaceChildren(errBox(ex.message)); }
    } }, h('h3', { style: 'margin-top:0' }, 'Contact the seller'), h('label', {}, 'Message'), msg, h('label', {}, 'Your phone (optional)'), phone, err, h('button', { class: 'btn', type: 'submit' }, 'Send message'));
  }
  document.title = `${l.title} – HomePost`;
  const locMap = h('div', { class: 'mapbox', style: 'height:320px' });
  if (l.lat != null) drawSingleMap(locMap, l);
  show(h('p', {}, h('a', { href: '/search' }, '← Back to search')),
    ...(l.is_test ? [h('div', { class: 'warn' }, 'TEST LISTING: this is not a real property and is not for sale or rent.')] : []),
    h('div', { class: 'detail' },
      h('div', {}, h('div', { class: 'gallery' }, main, thumbs),
        h('div', { class: 'price', style: 'font-size:1.8rem;margin-top:16px' }, priceText(l)),
        h('h1', { style: 'margin:4px 0' }, l.title),
        h('div', { class: 'meta' }, `${l.address}, ${l.city}, ${l.postcode}`),
        h('div', { class: 'facts' }, h('div', {}, h('b', {}, l.bedrooms), 'Bedrooms'), h('div', {}, h('b', {}, l.bathrooms), 'Bathrooms'), h('div', {}, h('b', {}, l.property_type), 'Type'), h('div', {}, h('b', {}, l.listing_type === 'sale' ? 'For sale' : 'To rent'), 'Listing')),
        favBtn, !d.is_owner && h('button', { class: 'fav', type: 'button', style: 'margin-left:8px', onclick: () => (me ? openReport(l) : needLogin(listingPath(l))) }, '⚑ Report'),
        h('h2', {}, 'Description'), h('p', { class: 'desc' }, l.description),
        l.lat != null && [h('h2', {}, 'Location'), locMap, h('p', { class: 'meta' }, `${l.address}, ${l.city}, ${l.postcode}`)],
        h('p', { class: 'meta' }, `Listed by ${l.seller_name} on ${fmtDate(l.created_at)}`)),
      side));
}

function pageAuth(mode) {
  const signup = mode === 'signup';
  const f = { name: h('input', { required: true, maxlength: 80, autocomplete: 'name' }), email: h('input', { type: 'email', required: true, autocomplete: 'email' }),
    phone: h('input', { type: 'tel', maxlength: 30, autocomplete: 'tel' }), password: h('input', { type: 'password', required: true, minlength: signup ? 8 : 1, autocomplete: signup ? 'new-password' : 'current-password' }) };
  const err = h('div');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.replaceChildren();
    try {
      const body = signup ? { name: f.name.value, email: f.email.value, phone: f.phone.value, password: f.password.value } : { email: f.email.value, password: f.password.value };
      await api('POST', signup ? '/api/signup' : '/api/login', body); me = (await api('GET', '/api/me')).user; renderNav();
      const next = sessionStorage.getItem('hp_next'); sessionStorage.removeItem('hp_next');
      toast(signup ? 'Welcome to HomePost!' : 'Welcome back!'); navigate(next || '/dashboard');
    } catch (ex) { err.replaceChildren(errBox(ex.message)); }
  } },
    signup && [h('label', {}, 'Full name'), f.name], h('label', {}, 'Email'), f.email, signup && [h('label', {}, 'Phone (optional)'), f.phone],
    h('label', {}, signup ? 'Password (8+ characters)' : 'Password'), f.password,
    err, signup && h('p', { class: 'meta' }, 'By creating an account you agree to our ', h('a', { href: '/terms' }, 'Terms'), ' and ', h('a', { href: '/privacy' }, 'Privacy policy'), '.'),
    h('button', { class: 'btn', type: 'submit' }, signup ? 'Create account' : 'Log in'));
  show(h('div', { class: 'authbox panel' }, h('h1', {}, signup ? 'Create your account' : 'Log in'), h('p', { class: 'meta' }, 'One free account for buying, renting and selling.'), form,
    h('p', {}, signup ? ['Already registered? ', h('a', { href: '/login' }, 'Log in')] : ['New here? ', h('a', { href: '/signup' }, 'Sign up free')])));
}

// Landing page and guide for people letting a room in their own home.
function pageLetRoom() {
  const start = () => h('a', { class: 'btn gold', href: me ? '/listing-form' : '/signup' }, 'Create your room listing');
  const free = freeNow();
  show(
    h('section', { class: 'hero' }, h('h1', {}, 'Letting a room?'), h('p', {}, `${free ? `List your first room free for ${config.days} days.` : `Message us and we will list your first room free for ${config.days} days.`} No agent fees and no commission. Enquiries come straight to you.`), start()),
    h('div', { class: 'grid' }, ...[
      ['1. Create your account', 'Sign up in under a minute.'],
      ['2. Add your room', `Choose “Room / house share”, add photos, rent and a description. ${free ? 'It goes live straight away, no card needed.' : 'Do not pay yet: message us first to get your first listing free.'}`],
      ['3. Get enquiries', `Messages arrive in your dashboard and email. After the free ${config.days} days it is ${fee()} per ${config.days} days, only if you choose to renew.`],
    ].map(([t, p]) => h('div', { class: 'panel' }, h('h3', { style: 'margin-top:0' }, t), h('p', { class: 'meta' }, p)))),
    h('p', { class: 'meta' }, 'The free offer is for early listings only, one per person. ', !free && h('span', {}, 'Message us at ', askFreeLink(), '. '), 'Not sure what to charge? ', h('a', { href: '/room-rent-calculator' }, 'Try the room rent calculator'), '.'),
    h('article', { class: 'guide' }, h('h2', {}, GUIDE.title), h('p', {}, GUIDE.intro),
      ...GUIDE.sections.flatMap(([t, ps]) => [h('h3', {}, t), ...ps.map((p) => h('p', {}, p))]),
      h('div', { class: 'notice' }, `${GUIDE.disclaimer} Checked ${GUIDE.checked}.`),
      h('ul', {}, GUIDE.links.map(([t, u]) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener' }, t)))),
      h('p', {}, start())));
}

// Rent calculator: the user's own figure against the UK average and the Rent a Room tax-free amount.
function pageRentCalc() {
  const gbp = (n) => '£' + Math.round(n).toLocaleString('en-GB');
  const rent = h('input', { type: 'number', min: 1, max: 5000, value: GUIDE.average.rent, inputmode: 'numeric' });
  const months = h('input', { type: 'number', min: 1, max: 12, value: 12, inputmode: 'numeric' });
  const shared = h('input', { type: 'checkbox' });
  const out = h('div', { class: 'panel', 'aria-live': 'polite' });
  const draw = () => {
    const r = Number(rent.value), m = Math.min(12, Math.max(1, Math.floor(Number(months.value) || 12)));
    if (!(r > 0)) return out.replaceChildren(h('p', { class: 'meta' }, 'Enter a monthly rent to see the figures.'));
    const year = r * m, free = shared.checked ? GUIDE.rentARoom / 2 : GUIDE.rentARoom, diff = r - GUIDE.average.rent;
    const compare = Math.abs(diff) < 1 ? 'the same as' : `${gbp(Math.abs(diff))} a month ${diff > 0 ? 'above' : 'below'}`;
    out.replaceChildren(...clean([
      h('div', { class: 'price' }, gbp(year) + ' a year'),
      h('p', {}, `About ${gbp(r * 12 / 52)} a week. Your rent is ${compare} the UK average of ${gbp(GUIDE.average.rent)}.`),
      year <= free ? h('div', { class: 'notice' }, `This is within the ${gbp(free)} Rent a Room tax-free amount, with ${gbp(free - year)} to spare.`)
        : h('div', { class: 'notice' }, `This is ${gbp(year - free)} over the ${gbp(free)} Rent a Room tax-free amount, so you would need to complete a tax return.`),
      h('a', { class: 'btn gold', href: '/let-a-room' }, freeNow() ? 'List your room free' : 'List your room'),
    ]));
  };
  [rent, months, shared].forEach((el) => el.addEventListener('input', draw));
  draw();
  show(h('h1', {}, 'Room rent calculator'),
    h('p', {}, 'See what a room could earn you in a year, how it compares with a typical rent and whether it fits within the tax-free Rent a Room amount.'),
    h('div', { class: 'panel' },
      h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Monthly rent you plan to charge (£)'), rent), h('div', {}, h('label', {}, 'Months let per year'), months)),
      h('label', { class: 'check' }, shared, ' I share the rental income with someone else')),
    out,
    h('p', { class: 'meta' }, 'UK average: ', h('a', { href: GUIDE.average.source, target: '_blank', rel: 'noopener' }, 'SpareRoom Rental Index'), `, ${GUIDE.average.period}, adverts with bills included. It is an average of asking rents, not a valuation: size, area, en-suite and bills all change what a room can get, and London pushes the UK figure up, so many towns are well below it. Count any extra charges for bills or meals as income too. General information only, not tax advice.`));
}

// Email link for asking us to publish a first listing free.
const askFreeLink = (title) => h('a', { href: 'mailto:' + BIZ.email + '?subject=' + encodeURIComponent('Free first listing' + (title ? ': ' + title : '')) }, BIZ.email);
// True when this visitor's next new listing would go live free automatically.
const freeNow = () => (me ? !!me.free_listing : config.free_left > 0);

function pageSell() {
  show(h('section', { class: 'hero' }, h('h1', {}, 'Sell or let your property'), h('p', {}, `Reach buyers and renters directly. ${freeNow() ? `Your first listing is free for ${config.days} days, then ` : ''}${fee()} per listing for every ${config.days} days, and you stay in control and can renew or remove any time.`),
      h('a', { class: 'btn gold', href: me ? '/listing-form' : '/signup' }, me ? 'Create a listing' : 'Sign up to get started')),
    h('div', { class: 'grid' },
      ...[['1. Create your free account', 'Sign up in under a minute.'], ['2. Add your property', 'Photos, price, description and location.'], [freeNow() ? '3. Go live free' : `3. Pay ${fee()} to go live`, `Your listing is visible to buyers for ${config.days} days. Renew to keep it up.`], ['4. Get enquiries', 'Messages from buyers land in your dashboard.']]
        .map(([t, p]) => h('div', { class: 'panel' }, h('h3', { style: 'margin-top:0' }, t), h('p', { class: 'meta' }, p)))));
}

async function pageDashboard(q) {
  if (!me) return needLogin('/dashboard');
  const sid = q && q.get('session_id');
  if (sid) { // returned from Stripe Checkout: confirm with the server, then clean the URL
    try { const r = await api('GET', '/api/stripe/confirm?session_id=' + encodeURIComponent(sid)); toast(r.paid ? 'Payment received and your listing is live!' : 'Payment not completed yet'); }
    catch (e) { toast(e.message); }
    history.replaceState(null, '', '/dashboard');
  }
  show(h('p', { class: 'empty' }, 'Loading…'));
  try {
    const [ls, en, ss] = await Promise.all([api('GET', '/api/my/listings'), api('GET', '/api/my/enquiries'), api('GET', '/api/my/saved-searches')]);
    const savedBox = h('div', {}, h('h2', {}, 'Saved searches & email alerts'),
      h('div', { class: 'panel' }, ss.searches.length ? ss.searches.map((s) => h('div', { class: 'msg', style: 'display:flex;justify-content:space-between;align-items:center;gap:10px' },
        h('a', { href: '/search?' + new URLSearchParams(s.params).toString() }, s.label),
        h('button', { class: 'btn danger small', onclick: async () => { await api('DELETE', '/api/saved-searches/' + s.id); toast('Alert removed'); pageDashboard(); } }, 'Stop alerts')))
        : h('p', { class: 'empty' }, 'No saved searches. On the search page, press “Email me new matches”.')));
    const pw = h('input', { type: 'password', placeholder: 'Your password', autocomplete: 'current-password' });
    const dangerBox = h('div', {}, h('h2', {}, 'Delete my account'),
      h('div', { class: 'panel' }, h('p', { class: 'meta' }, 'This permanently deletes your account, listings, messages and saved items. It cannot be undone and does not refund any fees.'),
        h('div', { class: 'row' }, pw, h('button', { class: 'btn danger', onclick: async () => {
          if (!confirm('Permanently delete your account and all your data?')) return;
          try { await api('DELETE', '/api/me', { password: pw.value }); me = null; renderNav(); toast('Your account has been deleted'); navigate('/'); } catch (e) { toast(e.message); }
        } }, 'Delete account'))));
    const rows = ls.listings.map((l) => h('tr', {},
      h('td', {}, h('a', { href: listingPath(l) }, l.title), h('div', { class: 'meta' }, `${l.city} · ${l.listing_type === 'sale' ? 'Sale' : 'Rent'} · ${gbp(l.price)}`)),
      h('td', {}, h('span', { class: 'status ' + l.status }, l.status === 'live' ? 'Live' : l.status === 'unpaid' ? 'Awaiting payment' : l.status === 'moderated' ? 'Removed' : 'Expired'), l.status === 'live' && h('div', { class: 'meta' }, 'until ' + fmtDate(l.paid_until)), l.featured && h('div', { class: 'meta' }, '★ Featured until ' + fmtDate(l.featured_until))),
      h('td', {}, l.enquiry_count),
      h('td', {}, l.status === 'moderated' ? h('span', { class: 'meta' }, 'Removed by HomePost. Contact support.') : h('div', { class: 'actions' },
        h('a', { class: 'btn small', href: '/pay/' + l.id }, l.status === 'live' ? 'Renew' : l.status === 'unpaid' && me.free_listing ? 'Publish free' : `Pay ${fee()}`),
        l.status === 'live' && h('a', { class: 'btn gold small', href: '/feature/' + l.id }, l.featured ? '★ Extend' : '★ Feature'),
        h('a', { class: 'btn secondary small', href: '/listing-form/' + l.id }, 'Edit'),
        h('button', { class: 'btn danger small', onclick: async () => { if (!confirm('Remove this listing? This cannot be undone.')) return; await api('DELETE', '/api/listings/' + l.id); toast('Listing removed'); pageDashboard(); } }, 'Remove')))));
    show(h('div', { class: 'resulthead' }, h('h1', { style: 'margin:0' }, 'My account'), h('a', { class: 'btn', href: '/listing-form' }, '+ New listing')),
      h('h2', {}, 'My listings (seller)'),
      ls.listings.length ? h('div', { class: 'panel', style: 'overflow-x:auto' }, h('table', {}, h('thead', {}, h('tr', {}, ['Property', 'Status', 'Enquiries', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows)))
        : h('div', { class: 'panel empty' }, 'You have no listings yet.'),
      h('h2', {}, 'Enquiries received'),
      h('div', { class: 'panel' }, en.received.length ? en.received.map((m) => h('div', { class: 'msg' }, h('strong', {}, `${m.from_name} `), h('span', { class: 'meta' }, `· ${m.from_email}${m.phone ? ' · ' + m.phone : ''} · ${fmtDate(m.created_at)}`),
          h('div', { class: 'meta' }, 'Re: ', h('a', { href: '/listing/' + m.listing_id }, m.title)), h('p', {}, m.message))) : h('p', { class: 'empty' }, 'No enquiries yet.')),
      h('h2', {}, 'Enquiries I sent (buyer)'),
      h('div', { class: 'panel' }, en.sent.length ? en.sent.map((m) => h('div', { class: 'msg' }, h('div', { class: 'meta' }, fmtDate(m.created_at) + ' · ', h('a', { href: '/listing/' + m.listing_id }, m.title)), h('p', {}, m.message))) : h('p', { class: 'empty' }, 'You haven\'t contacted any sellers yet.')), savedBox, dangerBox);
  } catch (e) { show(errBox(e.message)); }
}

async function pageSaved() {
  if (!me) return needLogin('/saved');
  try {
    const d = await api('GET', '/api/my/favourites');
    show(h('h1', {}, 'Saved properties'), d.listings.length ? h('div', { class: 'grid' }, d.listings.map(listingCard)) : h('p', { class: 'empty' }, 'Nothing saved yet. Tap “Save” on any property.'));
  } catch (e) { show(errBox(e.message)); }
}

async function pageListingForm(id) {
  if (!me) return needLogin('/listing-form' + (id ? '/' + id : ''));
  let ex = null;
  if (id) { try { ex = (await api('GET', '/api/listings/' + id)).listing; } catch (e) { return show(errBox(e.message)); } }
  let images = ex ? [...ex.images] : [];
  const v = (k, d = '') => (ex ? ex[k] : d);
  const f = {
    title: h('input', { required: true, maxlength: 120, value: v('title') }),
    listing_type: h('select', {}, [['sale', 'For sale'], ['rent', 'To rent (price per month)']].map(([a, b]) => h('option', { value: a, selected: v('listing_type', 'sale') === a }, b))),
    property_type: h('select', {}, config.property_types.map((t) => h('option', { value: t, selected: v('property_type') === t }, t))),
    price: h('input', { type: 'number', min: 1, required: true, value: v('price') }),
    bedrooms: h('input', { type: 'number', min: 0, max: 30, required: true, value: v('bedrooms', 2) }),
    bathrooms: h('input', { type: 'number', min: 0, max: 30, required: true, value: v('bathrooms', 1) }),
    address: h('input', { required: true, maxlength: 200, value: v('address') }),
    city: h('input', { required: true, maxlength: 80, value: v('city') }),
    postcode: h('input', { required: true, maxlength: 10, value: v('postcode') }),
    description: h('textarea', { required: true, maxlength: 5000, value: v('description') }),
  };
  // Tips for people letting a single room in a shared house
  const roomHint = h('div', { class: 'notice', style: 'margin-top:10px' }, 'Letting a room? Choose "To rent", enter the monthly rent for that room, set bedrooms to 1, and say in the description what is shared (kitchen, bathroom, living room) and whether bills are included.');
  const syncRoom = () => { roomHint.hidden = f.property_type.value !== 'Room / house share'; if (!roomHint.hidden && !ex) f.listing_type.value = 'rent'; };
  f.property_type.addEventListener('change', syncRoom); syncRoom();
  const photos = h('div', { class: 'photos' });
  const drawPhotos = () => photos.replaceChildren(...images.map((src, i) => h('div', { class: 'ph' }, h('img', { src, alt: '' }), h('button', { type: 'button', 'aria-label': 'Remove photo', onclick: () => { images.splice(i, 1); drawPhotos(); } }, '×'))));
  drawPhotos();
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, onchange: async () => {
    for (const fl of file.files) {
      if (images.length >= 6) { toast('Maximum 6 photos'); break; }
      if (fl.size > 3 * 1024 * 1024) { toast(`${fl.name} is over 3 MB`); continue; }
      images.push(await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(fl); }));
    }
    file.value = ''; drawPhotos();
  } });
  const err = h('div');
  const form = h('form', { class: 'panel', onsubmit: async (e) => {
    e.preventDefault(); err.replaceChildren();
    const body = { images }; for (const [k, el] of Object.entries(f)) body[k] = el.value;
    try {
      if (ex) { await api('PUT', '/api/listings/' + ex.id, body); toast('Listing updated'); navigate('/dashboard'); }
      else {
        const r = await api('POST', '/api/listings', body);
        if (r.free) { me.free_listing = false; toast('Your listing is live, free'); navigate('/listing/' + r.id); }
        else { toast('Saved, now pay to go live'); navigate('/pay/' + r.id); }
      }
    } catch (x) { err.replaceChildren(errBox(x.message)); }
  } },
    h('label', {}, 'Headline'), f.title, h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Listing type'), f.listing_type), h('div', {}, h('label', {}, 'Property type'), f.property_type)), roomHint,
    h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Price (£)'), f.price), h('div', {}, h('label', {}, 'Bedrooms'), f.bedrooms), h('div', {}, h('label', {}, 'Bathrooms'), f.bathrooms)),
    h('label', {}, 'Street address'), f.address, h('div', { class: 'row' }, h('div', {}, h('label', {}, 'Town / city'), f.city), h('div', {}, h('label', {}, 'Postcode'), f.postcode)),
    h('label', {}, 'Description'), f.description, h('label', {}, 'Photos (up to 6, JPEG/PNG/WebP, 3 MB each)'), file, photos, err,
    h('button', { class: 'btn', type: 'submit' }, ex ? 'Save changes' : freeNow() ? `Publish free for ${config.days} days` : 'Save and continue to payment'));
  show(h('h1', {}, ex ? 'Edit listing' : 'Create a listing'), form);
}

async function pagePay(id) {
  if (!me) return needLogin('/pay/' + id);
  let l;
  try { l = (await api('GET', '/api/listings/' + id)).listing; } catch (e) { return show(errBox(e.message)); }
  const err = h('div');
  const free = !!me.free_listing && l.status === 'unpaid';
  const btn = h('button', { class: 'btn', onclick: async () => {
    btn.disabled = true; err.replaceChildren();
    try {
      const r = await api('POST', `/api/listings/${id}/pay`, {});
      if (r.free) { me.free_listing = false; toast('Your listing is live, free'); navigate('/listing/' + id); return; }
      if (r.checkout_url) { location.href = r.checkout_url; return; } // Stripe-hosted checkout
      toast('Payment successful and your listing is live!'); navigate('/listing/' + id);
    } catch (x) { err.replaceChildren(errBox(x.message)); btn.disabled = false; }
  } }, free ? `Publish free for ${config.days} days` : config.payment_mode === 'stripe' ? `Pay ${fee()} securely with Stripe` : `Pay ${fee()} (test mode)`);
  if (free) return show(h('div', { class: 'authbox panel' }, h('h1', {}, 'Publish your listing'), h('p', {}, h('strong', {}, l.title)),
    h('p', {}, `Your first listing is free for ${config.days} days. No card needed. After that it is ${fee()} per ${config.days} days, only if you choose to renew.`), err, btn));
  show(h('div', { class: 'authbox panel' }, h('h1', {}, 'Publish your listing'),
    h('p', {}, h('strong', {}, l.title)), h('p', {}, `${fee()} keeps this listing live for ${config.days} days. Renewing early adds ${config.days} days to your current expiry.`),
    config.payment_mode === 'stripe'
      ? h('div', { class: 'notice' }, 'You will be taken to Stripe to pay by card. HomePost never sees your card details.')
      : h('div', { class: 'warn' }, 'Test mode: no real payment is taken and no card details are collected.'),
    l.status === 'unpaid' && h('div', { class: 'notice' }, 'First listing? Message us before you pay and we can publish it free: ', askFreeLink(l.title)), err, btn));
}

async function pageFeature(id) {
  if (!me) return needLogin('/feature/' + id);
  let l;
  try { l = (await api('GET', '/api/listings/' + id)).listing; } catch (e) { return show(errBox(e.message)); }
  const ffee = '£' + (config.feature_fee_pence / 100).toFixed(2);
  const err = h('div');
  const btn = h('button', { class: 'btn gold', onclick: async () => {
    btn.disabled = true; err.replaceChildren();
    try {
      const r = await api('POST', `/api/listings/${id}/feature`, {});
      if (r.checkout_url) { location.href = r.checkout_url; return; }
      toast('Your listing is now featured!'); navigate('/dashboard');
    } catch (x) { err.replaceChildren(errBox(x.message)); btn.disabled = false; }
  } }, config.payment_mode === 'stripe' ? `Pay ${ffee} securely with Stripe` : `Pay ${ffee} (test mode)`);
  show(h('div', { class: 'authbox panel' }, h('h1', {}, '★ Feature your listing'), h('p', {}, h('strong', {}, l.title)),
    h('ul', {}, h('li', {}, 'Pinned to the top of search results'), h('li', {}, 'Gold “Featured” badge and a spot on the home page'), h('li', {}, `Lasts ${config.feature_days} days for ${ffee}; buy again to extend`)),
    config.payment_mode === 'stripe' ? h('div', { class: 'notice' }, 'You will be taken to Stripe to pay by card.') : h('div', { class: 'warn' }, 'Test mode: no real payment is taken.'), err, btn));
}


// ---------- report a listing ----------
async function openReport(l) {
  let reasons = [];
  try { reasons = (await api('GET', '/api/report-reasons')).reasons; } catch (e) { return toast(e.message); }
  const reason = h('select', {}, [h('option', { value: '' }, 'Choose a reason…'), ...reasons.map((r) => h('option', { value: r }, r))]);
  const details = h('textarea', { maxlength: 1000, placeholder: 'Anything else we should know? (optional)', style: 'min-height:80px' });
  const err = h('div');
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) overlay.remove(); } },
    h('form', { class: 'panel modal', onsubmit: async (e) => {
      e.preventDefault(); err.replaceChildren();
      try { await api('POST', `/api/listings/${l.id}/report`, { reason: reason.value, details: details.value }); overlay.remove(); toast('Thanks. Our team will review this listing.'); }
      catch (x) { err.replaceChildren(errBox(x.message)); }
    } }, h('h3', { style: 'margin-top:0' }, 'Report this listing'), h('p', { class: 'meta' }, l.title), h('label', {}, 'Reason'), reason, h('label', {}, 'Details'), details, err,
      h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', type: 'submit' }, 'Send report'), h('button', { class: 'btn secondary', type: 'button', onclick: () => overlay.remove() }, 'Cancel'))));
  document.body.append(overlay);
}

// ---------- admin ----------
const pence = (n) => '£' + (n / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Admin overview: site visits (counted without cookies or stored IP addresses; bots and admins excluded).
function trafficBox(t) {
  const max = Math.max(1, ...t.days.map((d) => d.visitors));
  const card = (label, x) => h('div', { class: 'card stat' }, h('div', { class: 'price' }, String(x.visitors)), h('div', { class: 'meta' }, label), h('div', { class: 'meta' }, `${x.views} page load${x.views === 1 ? '' : 's'}`));
  return h('section', { class: 'traffic' }, h('h2', {}, 'Site visits'),
    h('div', { class: 'grid' }, card('Visitors today', t.today), card('Visitors, last 7 days', t.week), card('Visitors, last 30 days', t.month)),
    h('div', { class: 'panel' }, h('div', { class: 'meta' }, 'Visitors per day, last 14 days'),
      h('div', { class: 'tbars' }, t.days.map((d) => h('div', { class: 'tbar', title: `${d.day}: ${d.visitors}` },
        h('span', { class: 'tnum' }, d.visitors ? String(d.visitors) : ''), h('i', { style: `height:${Math.max(3, Math.round(d.visitors / max * 100))}%` }), h('span', { class: 'tday' }, d.day.slice(8)))))),
    sourcesBox(t.sources || []),
    h('p', { class: 'meta' }, 'Each person is counted once per day. The 7 and 30 day figures add up each day’s visitors, so someone who comes back on several days is counted each day. Page loads are full page loads, not clicks within the site. Bots and your own admin visits are not counted, and no cookies or IP addresses are stored.'));
}

const SOURCE_NAMES = { direct: 'Direct (typed in, bookmarks, some apps)', untracked: 'Before source tracking started', facebook: 'Facebook', facebook_ad: 'Facebook ad', instagram: 'Instagram', tiktok: 'TikTok', x: 'X (Twitter)', linkedin: 'LinkedIn', reddit: 'Reddit', whatsapp: 'WhatsApp', youtube: 'YouTube', pinterest: 'Pinterest', nextdoor: 'Nextdoor', email: 'Email', google: 'Google', google_ad: 'Google ad', bing: 'Bing', duckduckgo: 'DuckDuckGo', yahoo: 'Yahoo', ecosia: 'Ecosia' };
const sourceName = (s) => SOURCE_NAMES[s] || (s.includes('.') ? s : s.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()));
// Where visitors came from, last 7 and 30 days.
function sourcesBox(rows) {
  const max = Math.max(1, ...rows.map((r) => r.month));
  return h('div', { class: 'panel' }, h('div', { class: 'meta' }, 'Where visitors came from'),
    rows.length ? h('table', { class: 'srcs' }, h('tr', {}, h('th', {}, 'Source'), h('th', {}, '7 days'), h('th', {}, '30 days')),
      rows.map((r) => h('tr', {}, h('td', {}, h('div', {}, sourceName(r.s)), h('i', { style: `width:${Math.max(2, Math.round(r.month / max * 100))}%` })), h('td', {}, String(r.week)), h('td', {}, String(r.month)))))
      : h('p', { class: 'empty' }, 'No visits yet.'),
    h('p', { class: 'meta' }, 'Tip: to track a particular advert or post, add a tag to the link, for example homepostuk.co.uk/?utm_source=facebook_ad. It will show here as its own line.'));
}

async function pageAdmin(q) {
  if (!me) return needLogin('/admin');
  if (!me.is_admin) return show(errBox('Admins only.'));
  const tab = q.get('tab') || 'overview';
  const tabs = [['overview', 'Overview'], ['reports', 'Reports'], ['listings', 'Listings'], ['users', 'Users'], ['log', 'Activity log']];
  const bar = h('div', { class: 'tabs viewtoggle admintabs' }, tabs.map(([k, t]) => h('button', { type: 'button', class: tab === k ? 'on' : '', onclick: () => { navigate('/admin?tab=' + k); } }, t)));
  const body = h('div', {}, h('p', { class: 'empty' }, 'Loading…'));
  show(h('h1', {}, '🛡 Admin'), bar, body);
  const redo = () => pageAdmin(q);
  const act = (fn, msg) => async () => { try { await fn(); toast(msg); redo(); } catch (e) { toast(e.message); } };
  try {
    if (tab === 'overview') {
      const s = await api('GET', '/api/admin/stats');
      const stat = (label, value, href) => h('a', { class: 'card stat', href: href || null }, h('div', { class: 'price' }, value), h('div', { class: 'meta' }, label));
      body.replaceChildren(h('div', { class: 'grid' },
        stat('Open reports', s.open_reports, '/admin?tab=reports'), stat('Live listings', s.live_listings, '/admin?tab=listings'), stat('Users', s.users, '/admin?tab=users'),
        stat('Suspended users', s.suspended_users), stat('Enquiries (30 days)', s.enquiries_30d), stat('Revenue (30 days)', pence(s.revenue_30d_pence)), stat('Revenue (all time)', pence(s.revenue_total_pence))),
        h('div', { class: 'panel', style: 'margin-top:20px' }, h('h3', { style: 'margin-top:0' }, `Test listings: ${s.test_listings}`),
          h('p', { class: 'meta' }, 'Clearly labelled sample listings for showing how the site works. They have no messages, are hidden from Google and alerts, and expire after 30 days.'),
          h('div', { class: 'row' },
            h('button', { class: 'btn secondary', type: 'button', onclick: act(() => api('POST', '/api/admin/test-listings', {}), s.test_listings ? 'Test listings replaced' : 'Added 10 test listings') }, s.test_listings ? 'Replace the test listings' : 'Add 10 test listings'),
            s.test_listings > 0 && h('button', { class: 'btn danger', type: 'button', onclick: act(async () => { if (!confirm('Delete all test listings? This cannot be undone.')) throw new Error('Cancelled'); await api('DELETE', '/api/admin/test-listings'); }, 'Test listings deleted') }, 'Delete all test listings'))),
        trafficBox(s.traffic));
    } else if (tab === 'reports') {
      const status = q.get('status') === 'resolved' ? 'resolved' : 'open';
      const { reports } = await api('GET', '/api/admin/reports?status=' + status);
      const sw = h('div', { class: 'tabs viewtoggle', style: 'margin-bottom:12px' },
        h('button', { type: 'button', class: status === 'open' ? 'on' : '', onclick: () => { navigate('/admin?tab=reports&status=open'); } }, 'Open'),
        h('button', { type: 'button', class: status === 'resolved' ? 'on' : '', onclick: () => { navigate('/admin?tab=reports&status=resolved'); } }, 'Resolved'));
      body.replaceChildren(sw, reports.length ? h('div', { class: 'panel' }, reports.map((r) => h('div', { class: 'msg' },
        h('strong', {}, r.reason), h('span', { class: 'meta' }, ` · ${fmtDate(r.created_at)} · reported by ${r.reporter_name} (${r.reporter_email})`),
        h('div', {}, h('a', { href: '/listing/' + r.listing_id }, r.title), h('span', { class: 'meta' }, ` · ${r.city} · seller ${r.seller_name} (${r.seller_email})`)),
        r.details && h('p', {}, r.details),
        status === 'open'
          ? h('div', { class: 'actions' }, h('button', { class: 'btn danger small', onclick: act(async () => { const reason = prompt('Reason to tell the seller (optional):', r.reason); if (reason === null) throw new Error('Cancelled'); await api('POST', `/api/admin/reports/${r.id}/resolve`, { action: 'remove', reason }); }, 'Listing removed') }, 'Remove listing'),
              h('button', { class: 'btn secondary small', onclick: act(() => api('POST', `/api/admin/reports/${r.id}/resolve`, { action: 'dismiss' }), 'Report dismissed') }, 'Dismiss'))
          : h('div', { class: 'meta' }, 'Resolved: ' + r.resolution)))) : h('p', { class: 'empty' }, status === 'open' ? 'No open reports. 🎉' : 'Nothing resolved yet.'));
    } else if (tab === 'listings') {
      const term = q.get('q') || ''; const reported = q.get('reported') === '1';
      const search = h('input', { value: term, placeholder: 'Search title, city, postcode or seller email' });
      const go = (patch) => { const p = new URLSearchParams({ tab: 'listings', q: search.value.trim(), ...(reported ? { reported: '1' } : {}), ...patch }); for (const [k, v] of [...p]) if (!v) p.delete(k); navigate('/admin?' + p); };
      const { listings } = await api('GET', '/api/admin/listings?' + new URLSearchParams({ q: term, ...(reported ? { reported: '1' } : {}) }));
      body.replaceChildren(h('form', { class: 'row', style: 'margin-bottom:12px', onsubmit: (e) => { e.preventDefault(); go({}); } }, search, h('button', { class: 'btn', type: 'submit' }, 'Search'),
          h('button', { class: 'btn secondary', type: 'button', onclick: () => go({ reported: reported ? '' : '1' }) }, reported ? 'Show all' : '⚑ Reported only')),
        listings.length ? h('div', { class: 'panel', style: 'overflow-x:auto' }, h('table', {}, h('thead', {}, h('tr', {}, ['Listing', 'Seller', 'Status', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, listings.map((l) => h('tr', {}, h('td', {}, h('a', { href: listingPath(l) }, l.title), h('div', { class: 'meta' }, `${l.city} · ${gbp(l.price)}${l.open_reports ? ' · ⚑ ' + l.open_reports + ' open report(s)' : ''}`)),
            h('td', {}, l.seller_name, h('div', { class: 'meta' }, l.seller_email)),
            h('td', {}, h('span', { class: 'status ' + (l.status === 'moderated' ? 'expired' : l.status) }, l.status === 'moderated' ? 'Removed' : l.status), l.featured && h('div', { class: 'meta' }, '★ Featured')),
            h('td', {}, (l.status === 'unpaid' || l.status === 'expired') && h('button', { class: 'btn gold small', style: 'margin-right:6px', onclick: act(async () => { if (!confirm(`Publish "${l.title}" for ${config.days} days at no charge?`)) throw new Error('Cancelled'); await api('POST', `/api/admin/listings/${l.id}/publish-free`, {}); }, 'Listing published free') }, 'Publish free'),
              l.status === 'moderated'
              ? h('button', { class: 'btn secondary small', onclick: act(() => api('POST', `/api/admin/listings/${l.id}/restore`, {}), 'Listing restored') }, 'Restore')
              : h('button', { class: 'btn danger small', onclick: act(async () => { const reason = prompt('Reason to tell the seller (optional):'); if (reason === null) throw new Error('Cancelled'); await api('POST', `/api/admin/listings/${l.id}/remove`, { reason }); }, 'Listing removed') }, 'Remove'))))))) : h('p', { class: 'empty' }, 'No listings found.'));
    } else if (tab === 'users') {
      const term = q.get('q') || '';
      const search = h('input', { value: term, placeholder: 'Search name or email' });
      const { users } = await api('GET', '/api/admin/users?q=' + encodeURIComponent(term));
      body.replaceChildren(h('form', { class: 'row', style: 'margin-bottom:12px', onsubmit: (e) => { e.preventDefault(); navigate('/admin?tab=users&q=' + encodeURIComponent(search.value.trim())); } }, search, h('button', { class: 'btn', type: 'submit' }, 'Search')),
        h('div', { class: 'panel', style: 'overflow-x:auto' }, h('table', {}, h('thead', {}, h('tr', {}, ['User', 'Joined', 'Listings', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, users.map((u) => h('tr', {}, h('td', {}, u.name, u.is_admin && h('span', { class: 'status live', style: 'margin-left:6px' }, 'admin'), u.suspended && h('span', { class: 'status expired', style: 'margin-left:6px' }, 'suspended'), h('div', { class: 'meta' }, u.email)),
            h('td', {}, fmtDate(u.created_at)), h('td', {}, u.listings),
            h('td', {}, u.is_admin ? null : u.suspended
              ? h('button', { class: 'btn secondary small', onclick: act(() => api('POST', `/api/admin/users/${u.id}/unsuspend`, {}), 'User restored') }, 'Restore')
              : h('button', { class: 'btn danger small', onclick: act(async () => { const reason = prompt(`Suspend ${u.email}? Their listings will be hidden and they will be logged out. Reason (optional):`); if (reason === null) throw new Error('Cancelled'); await api('POST', `/api/admin/users/${u.id}/suspend`, { reason }); }, 'User suspended') }, 'Suspend'))))))));
    } else {
      const { entries } = await api('GET', '/api/admin/audit');
      body.replaceChildren(h('div', { class: 'panel' }, entries.length ? entries.map((e) => h('div', { class: 'msg' }, h('strong', {}, e.action.replace(/_/g, ' ')), h('span', { class: 'meta' }, ` · ${e.target} · ${e.admin_email} · ${new Date(e.created_at).toLocaleString('en-GB')}`), e.note && h('p', {}, e.note))) : h('p', { class: 'empty' }, 'No admin actions yet.')));
    }
  } catch (e) { body.replaceChildren(errBox(e.message)); }
}

// ---------- router ----------
async function router() {
  document.title = 'HomePost – Find your next home';
  const path = location.pathname;
  const q = new URLSearchParams(location.search);
  const parts = path.split('/').filter(Boolean);
  try {
    if (!parts.length) return await pageHome();
    switch (parts[0]) {
      case 'search': return await pageSearch(q);
      case 'listing': return await pageListing(parts[1]);
      case 'login': return pageAuth('login');
      case 'signup': return pageAuth('signup');
      case 'sell': return pageSell();
      case 'let-a-room': return pageLetRoom();
      case 'room-rent-calculator': return pageRentCalc();
      case 'dashboard': return await pageDashboard(q);
      case 'saved': return await pageSaved();
      case 'listing-form': return await pageListingForm(parts[1]);
      case 'pay': return await pagePay(parts[1]);
      case 'admin': return await pageAdmin(q);
      case 'feature': return await pageFeature(parts[1]);
      case 'terms': case 'privacy': case 'cookies': return pageLegal(parts[0]);
      default: return show(h('p', { class: 'empty' }, 'Page not found.'), h('a', { href: '/' }, 'Go home'));
    }
  } catch (e) { show(errBox(e.message)); }
}

(async function init() {
  try { config = await api('GET', '/api/config'); me = (await api('GET', '/api/me')).user; } catch {}
  if (location.hash.startsWith('#/')) history.replaceState(null, '', location.hash.slice(1)); // old-style links
  renderNav();
  window.addEventListener('popstate', router);
  router();
})();
