# SportsVIA

Qualification compliance platform for the sports industry. This repository holds the **staff web app**: staff sign in, add their qualifications, and show a live Digital ID. The organisation dashboard comes next and will use the same data.

Built to run on Cloudflare (Workers + D1 database + R2 file storage) with **no outside packages**.

## What's in here
| Path | What it is |
|---|---|
| `src/engine.js` | The compliance engine: works out when each qualification expires and whether someone is cleared for each role |
| `src/worker.js` | The server: sign-in, the API the app uses, and the public page a QR scan opens |
| `src/verify-page.js` | That public verification page |
| `src/report.js`, `src/pdf.js` | Organisation PDF reports, and the small PDF writer behind them |
| `src/plans.js`, `src/accounts.js` | Self-serve sign-up: free trial, plans and prices, leaving and closing |
| `public/start/` | Sign-up pages: start a free trial, choose a plan, or download your data and leave |
| `public/` | The staff app (HTML, CSS, JavaScript), the QR code generator, and the organisation app in `public/org/` |
| `migrations/` | Database structure (`0001`), GSA positions and qualifications (`0002`), organisations, memberships and approvals (`0003`) |
| `data/gsa_requirements_seed.json` | GSA policy Part 1 as structured data; `npm run seed:sql` rebuilds migration `0002` from it |
| `dev/` | Lets the app run on a computer without Cloudflare, for testing |
| `test/` | 41 automated tests (`npm test`) |

## Statuses
- **Cleared**: every mandatory requirement for the role is met.
- **Cleared, due soon**: met, but something expires within 30 days, or a "once employed" item is still to do.
- **Not cleared**: a mandatory requirement is missing, expired, or still awaiting verification.
- **Partly cleared**: cleared for some roles but not others.

## How it works
- **Staff app (free).** Anyone can sign up and keep a qualification passport. They choose qualifications from the SportsVIA list, and SportsVIA verifies each one. With no organisation there is no Cleared or Not cleared, just which qualifications are current.
- **Organisations (paid per active member).** An organisation invites a person by email and offers a role. The person sees exactly which qualifications the organisation will be able to see and chooses to accept or decline. Once linked, the role's requirements become the person's to-do list, and each role gets its own Cleared tick.
- **Two checks.** A qualification counts towards an organisation's tick only when **SportsVIA has verified it and that organisation has approved it**. If SportsVIA later rejects something an organisation approved, the tick is removed and the event is logged for the organisation.
- **Privacy.** An organisation only ever sees the qualifications its roles require or desire.
- **Records after someone leaves.** The organisation keeps what it reviewed while the person was linked, for 7 years after they leave (`RETENTION_YEARS` in `src/data.js`). Anything new stays private to the person. The invitation tells people this before they accept.

## Organisation app (`/org/`)
**Reports** is live: choose staff (current and former, filter by role), choose qualifications, and download a PDF with a summary table and copies of the evidence (two per page). Photos are placed in the PDF; other files (for example PDF certificates) are attached inside it. Every report is logged. Overview, Members and Approvals screens come next; their server side is already built under `/api/org/<orgId>/…`.

To give someone access to an organisation account, sign in as a SportsVIA verifier and use **Give someone access to an organisation account** on the verification screen.

## How a qualification gets verified by SportsVIA
1. A person uploads a photo or PDF and enters the dates.
2. It shows as **Being checked** and does not count yet.
3. A SportsVIA verifier (anyone listed in `ADMIN_EMAILS`) opens the queue from the shield icon, checks the document, and chooses **Verify**, **Accept provisionally** (Blue Card approval emails only) or **Not accepted** (with a reason the person sees).

The organisation side (invite, assign roles, approve, end membership) is built in the server under `/api/org/<orgId>/…`; its screens come with the organisation app.

## Digital ID
The QR code holds a signed code that changes every minute. Scanning it opens `/v/<code>`, which shows the person's live status, roles and qualifications held (never card numbers). Codes older than a minute show "Code expired", so screenshots don't work.

## Run it locally
Needs Node.js 22 or newer.
```
npm run dev     # http://localhost:8787 – sign in as admin@example.com to see the verifier queue
npm test
```
Sign-in links appear on screen while `AUTH_MODE` is `pilot` (only for addresses in `PILOT_EMAILS` or `ADMIN_EMAILS`) or `dev` (anyone; local only).

## Put it online (Cloudflare)
1. **Database**: Cloudflare dashboard → Storage & Databases → D1 → Create, named `sportsvia`. Copy its Database ID into `wrangler.toml`.
2. **File storage**: R2 → Create bucket `sportsvia-documents`, location hint **Oceania**.
3. **App**: Workers & Pages → Create → Import a repository → `csdservices/sportsvia`, project name `sportsvia`. Keep the default build settings and the default API token.
4. **Settings → Variables and Secrets**: add a secret `ID_SECRET` (long random text).
5. **Email sign-in (later)**: create a Resend account, verify your domain, add the secret `RESEND_API_KEY`, set `MAIL_FROM` in `wrangler.toml`, and change `AUTH_MODE` to `email`.

The app sets up and updates its own database: the first request after each deploy applies any new file in `migrations/` (see `src/migrate.js`). After adding a migration, run `npm run build:migrations`. Every push to `main` then deploys automatically.

## Billing (Stripe) — switched off until the business is set up

Everything is built and tested; nothing charges until `BILLING_MODE` is changed.

1. Create a Stripe account (needs the ABN and a bank account). Stay in **test mode** first.
2. In Stripe, create a product per plan with **recurring, per-unit prices in AUD** (unit amount = the per-member rate in `src/plans.js`), monthly and yearly. Optionally a 10% GST tax rate (exclusive).
3. Add a webhook endpoint `https://<your address>/api/billing/webhook` for: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.finalized`, `invoice.paid`, `invoice.payment_failed`.
4. In Cloudflare (Workers → sportsvia → Settings → Variables and secrets) add secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, and variables `STRIPE_PRICE_BASIC_MONTHLY`, `STRIPE_PRICE_BASIC_ANNUAL` (and `STRIPE_GST_RATE` if used).
5. Set `BILLING_MODE = "test"` in `wrangler.toml`, try it with Stripe's test cards, then switch to live keys and `"live"`.

Organisations set up by SportsVIA (GSA, the demo) are never sent to Stripe.

## Website

The public website lives in `public/site/` and is at `/site/` on any address. When there's a domain, add it to `SITE_HOSTS` in `wrangler.toml` and `/` on that domain shows the website (the app address still opens the passport).

## Data protection

- **Field encryption.** Set the `DATA_KEY` secret (Workers → sportsvia → Settings → Variables and secrets, type Secret) to a long random value, e.g. from a password manager's generator (40+ characters). Dates of birth and licence/card numbers are then stored encrypted (AES-256-GCM). Existing values are encrypted the next morning, or straight away from Control Centre → System → Data protection. **Keep a copy of DATA_KEY somewhere safe: if it's lost, those values can't be read again.** Never change it once set.
- **Weekly backups.** Every Sunday the database (all tables except sign-in secrets) is gzipped, encrypted with `BACKUP_KEY` (or `DATA_KEY`) and saved to R2 at `backups/YYYY-MM-DD.svbak`; the last 12 are kept. Make one any time from Control Centre → System. To read one: download it from R2, then `BACKUP_KEY=... node scripts/restore-backup.js FILE.svbak > backup.json` (add `--decrypt-fields` with `DATA_KEY` set to show dates of birth and licence numbers). D1 Time Travel also restores the live database to any minute in the last 7 days (30 on Workers Paid).
- **7-year clean-up.** Each morning, links that ended more than 7 years ago have the organisation's copies removed (approvals, roles, Blue Card links, Working with Children steps and exemptions, organisation notifications) and the link anonymised. People's own passports are untouched. Activity history and email logs older than 7 years, and website enquiries answered over 2 years ago, are deleted too.
- On the Workers Free plan each run has 10 ms of CPU; as the database grows the weekly backup may need Workers Paid.
