'use strict';
// Demo data for local development: node seed.js
const crypto = require('node:crypto');
const { db } = require('./db');

const now = Date.now();
const DAY = 86400000;

function user(name, email, phone, password) {
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) return existing.id;
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return Number(db.prepare('INSERT INTO users (name,email,phone,password_hash,salt,created_at) VALUES (?,?,?,?,?,?)')
    .run(name, email, phone, hash, salt, now).lastInsertRowid);
}

const seller = user('Demo Seller', 'seller@homepost.test', '07700 900123', 'password123');
user('Demo Buyer', 'buyer@homepost.test', '', 'password123');

if (db.prepare('SELECT COUNT(*) c FROM listings').get().c > 0) {
  console.log('Listings already exist, skipping demo listings.');
  process.exit(0);
}

const demo = [
  ['Charming Victorian terrace near the park', 'sale', 465000, 'Terraced', 3, 2, '14 Elm Grove', 'Bristol', 'BS6 6AB', 'Beautifully presented three-bedroom Victorian terrace with original features, a modern kitchen-diner and a south-facing garden. Moments from the park and local cafes.'],
  ['Modern 2-bed apartment with balcony', 'sale', 289950, 'Flat', 2, 1, 'Flat 12, Quay House, Salford Quays', 'Manchester', 'M50 3AA', 'Bright, open-plan apartment on the 4th floor with a private balcony, secure parking and 24-hour concierge. Excellent transport links.'],
  ['Spacious detached family home', 'sale', 725000, 'Detached', 5, 3, '7 Orchard Lane', 'Leeds', 'LS16 7AB', 'Impressive five-bedroom detached house in a quiet cul-de-sac. Large kitchen, home office, double garage and a landscaped rear garden.'],
  ['Cosy cottage with countryside views', 'sale', 345000, 'Cottage', 2, 1, 'Rose Cottage, Mill Road', 'York', 'YO19 6AA', 'Characterful two-bedroom cottage with exposed beams, an inglenook fireplace and views over open fields. Ideal as a village retreat.'],
  ['Stylish studio in the city centre', 'rent', 1150, 'Flat', 0, 1, '3 Castle Street', 'Edinburgh', 'EH2 3AA', 'Fully furnished studio in a prime location. Bills not included. Available now, 6-month minimum tenancy. Per calendar month.'],
  ['Two-bed flat close to the station', 'rent', 1450, 'Flat', 2, 1, '88 Station Road', 'Birmingham', 'B2 4AB', 'Recently refurbished two-bedroom flat with new kitchen and bathroom. Five minutes to New Street. Per calendar month, unfurnished.'],
  ['Three-bed semi with garden and driveway', 'rent', 1650, 'Semi-detached', 3, 2, '21 Meadow Way', 'Cardiff', 'CF14 2AB', 'Well-kept family home with off-road parking and a lawned garden. Close to good schools. Pets considered. Per calendar month.'],
  ['Luxury penthouse with river views', 'sale', 1250000, 'Flat', 3, 3, 'Penthouse, 1 Riverside Walk', 'London', 'SE1 9AA', 'A show-stopping penthouse spanning the top floor with wraparound terrace, floor-to-ceiling windows and two secure parking spaces.'],
  ['Bungalow with large south-facing garden', 'sale', 399000, 'Bungalow', 3, 2, '5 The Crescent', 'Norwich', 'NR4 7AA', 'Immaculate three-bedroom detached bungalow on a generous plot. Single-storey living, conservatory and a detached garage.'],
  ['Renovated terrace, ideal for professionals', 'rent', 1250, 'Terraced', 2, 1, '33 Albert Street', 'Sheffield', 'S10 2AA', 'Newly renovated two-bedroom terrace with a stylish open-plan living area and small courtyard garden. Per calendar month.'],
];
const ins = db.prepare(
  `INSERT INTO listings (user_id,title,description,listing_type,price,property_type,bedrooms,bathrooms,address,city,postcode,images,paid_until,published_at,featured_until,created_at)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,'[]',?,?,?,?)`
);
// the first two demo listings are "Featured" for 7 days so you can see the gold badge
demo.forEach((d, i) => ins.run(seller, d[0], d[9], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], now + 30 * DAY, now - i * 3600000, i < 2 ? now + 7 * DAY : 0, now - i * 3600000));
console.log(`Seeded ${demo.length} listings. Demo logins: seller@homepost.test / buyer@homepost.test (password: password123)`);
