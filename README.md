# SportsVIA

Qualification compliance platform for the sports industry. This repository holds the **staff web app**: staff sign in, add their qualifications, and show a live Digital ID. The organisation dashboard comes next and will use the same data.

Built to run on Cloudflare (Workers + D1 database + R2 file storage) with **no outside packages**.

## What's in here
| Path | What it is |
|---|---|
| `src/engine.js` | The compliance engine: works out when each qualification expires and whether someone is cleared for each role |
| `src/worker.js` | The server: sign-in, the API the app uses, and the public page a QR scan opens |
| `src/verify-page.js` | That public verification page |
| `public/` | The staff app itself (HTML, CSS, JavaScript) and the QR code generator |
| `migrations/` | Database structure (`0001`) and GSA positions and qualifications (`0002`) |
| `data/gsa_requirements_seed.json` | GSA policy Part 1 as structured data; `npm run seed:sql` rebuilds migration `0002` from it |
| `dev/` | Lets the app run on a computer without Cloudflare, for testing |
| `test/` | 36 automated tests (`npm test`) |

## Statuses
- **Cleared**: every mandatory requirement for the role is met.
- **Cleared, due soon**: met, but something expires within 30 days, or a "once employed" item is still to do.
- **Not cleared**: a mandatory requirement is missing, expired, or still awaiting verification.
- **Partly cleared**: cleared for some roles but not others.

## How a qualification gets verified
1. A staff member uploads a photo or PDF and enters the dates.
2. It shows as **Awaiting verification** and does not count yet.
3. A SportsVIA verifier (anyone listed in `ADMIN_EMAILS`) opens the queue from the shield icon, checks the document, and chooses **Verify**, **Accept provisionally** (Blue Card approval emails only) or **Not accepted** (with a reason the staff member sees).

## Digital ID
The QR code holds a signed code that changes every minute. Scanning it opens `/v/<code>`, which shows the person's live status, roles and qualifications held (never card numbers). Codes older than a minute show "Code expired", so screenshots don't work.

## Run it locally
Needs Node.js 22 or newer.
```
npm run dev     # http://localhost:8787 – sign in as admin@example.com to see the verifier queue
npm test
```
Sign-in links appear on screen while `AUTH_MODE` is `dev`.

## Put it online (Cloudflare)
1. **Database**: Cloudflare dashboard → Storage & Databases → D1 → Create, named `sportsvia`. Copy its Database ID into `wrangler.toml`.
2. **File storage**: R2 → Create bucket `sportsvia-documents`, location hint **Oceania**.
3. **App**: Workers & Pages → Create → Import a repository → `csdservices/sportsvia`. Set the deploy command to
   `npx wrangler d1 migrations apply sportsvia --remote && npx wrangler deploy`
   so database updates run before each release.
4. **Settings → Variables and Secrets**: add a secret `ID_SECRET` (long random text), and set `ADMIN_EMAILS` to your email.
5. **Email sign-in (later)**: create a Resend account, verify your domain, add the secret `RESEND_API_KEY`, set `MAIL_FROM`, and change `AUTH_MODE` to `email`.

Every push to `main` then deploys automatically.
