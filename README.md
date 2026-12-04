# HomePost

UK property marketplace: free for buyers/renters, sellers pay per listing per 30 days.

## Run
Requires Node.js 22.5+ (built-in `node:sqlite`; no npm install needed).

    node seed.js     # optional demo data (seller@homepost.test / buyer@homepost.test, password: password123)
    node server.js   # http://localhost:3000

Set environment variables in the same PowerShell window before `node server.js`, e.g. `$env:STRIPE_SECRET_KEY = "sk_test_..."`.

## Features
- Accounts (scrypt hashes, httpOnly session cookie), self-service account deletion
- Buyers: free search + filters, list or **map view** (plus a location map on every listing), **radius search** (1 to 50 miles around a town/postcode) and **Near me**, favourites, message sellers, **saved searches with email alerts**
- Sellers: listings with photos, 19.99 GBP / 30 days, renew, enquiries inbox, **Featured boost** (14.99 GBP / 7 days: top of search, gold badge, home page)
- Emails: welcome, new-enquiry (to seller, reply-to buyer), enquiry confirmation, payment receipts, expiry reminder (3 days before), saved-search alerts

## Environment variables
| Variable | Purpose |
|---|---|
| `STRIPE_SECRET_KEY` | Enables real Stripe Checkout (test key `sk_test_...` first). Unset = free test mode |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` for `POST /api/stripe/webhook` (event `checkout.session.completed`) |
| `BASE_URL` | Public site URL (used in Stripe redirects and email links), e.g. `https://homepost.co.uk` |
| `RESEND_API_KEY` | Sends real email via resend.com. Unset = emails are saved to the `outbox` table and logged |
| `MAIL_FROM` | e.g. `HomePost <alerts@yourdomain.co.uk>` (domain must be verified in Resend) |
| `ADMIN_EMAILS` | Comma-separated emails that get admin access, e.g. `you@yourdomain.co.uk` |
| `PORT`, `DATA_DIR` | Port (default 3000) and where the database/uploads live (default `./data`) |

## Stripe notes
- Sellers pay on Stripe-hosted Checkout; card data never touches this server. The return page confirms with Stripe and a webhook is the backup. Both are idempotent.
- Local webhook testing: `stripe listen --forward-to localhost:3000/api/stripe/webhook`. Test card 4242 4242 4242 4242.
- Renewal is a manual one-off payment each 30 days (not an auto-renewing subscription).

## Maps and third parties
Postcodes are geocoded with postcodes.io when a listing is saved. The map view loads Leaflet from unpkg and tiles from OpenStreetMap (fine for light use; for production traffic use a tile provider such as MapTiler/Mapbox and respect OSM's tile policy). 

## Admin area
Set ADMIN_EMAILS (comma-separated) to the email(s) of your admin account(s); those users see an Admin link (/admin). It has an overview (reports, listings, users, revenue), a report queue, listing moderation (remove/restore, seller is emailed), user suspension, and an activity log. Anyone logged in can report a listing from its page.

## Hero photo
Drop a `hero.jpg` into `public/` to show it behind the home page search box.

## Before going live
- Host it with HTTPS (also set the `Secure` flag on the cookie), set `BASE_URL`, live Stripe keys, and real email (Resend).
- Back up `data/` (SQLite DB and uploaded photos) or move them to managed storage.
- Remove demo accounts (delete `data/`).


## Search engines (SEO)
Pages use clean addresses (/listing/12/nice-flat). The server adds a title, description, canonical link, share-preview tags and structured data to each page, serves /sitemap.xml and /robots.txt, and marks private pages (login, dashboard, admin, filtered searches) noindex. **Set BASE_URL to your real https address** or the sitemap and canonical links will point at localhost. After launch, add the site in Google Search Console and submit /sitemap.xml.

## Hosting (Render)
The Dockerfile and render.yaml deploy this app to Render with a 1 GB permanent disk mounted at /data (database and photos live there). Set BASE_URL to the final https address. TRUST_PROXY=1 is already set in the Dockerfile so rate limits see real visitor addresses.
