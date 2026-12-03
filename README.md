# SportsVIA

Qualification compliance platform for the sports industry.

## What's here so far
- `src/engine.js` – the compliance engine: works out when each qualification expires and whether a person is cleared for each role.
- `db/schema.sql` – database structure (Cloudflare D1 / SQLite).
- `data/gsa_requirements_seed.json` – GSA positions and qualifications (from the GSA Staff Position Qualifications Policy, Part 1).
- `db/seed_gsa.sql` – the same data as database inserts (`npm run seed:sql` regenerates it).
- `test/` – automated tests (`npm test`).

## Statuses
- **Cleared** – every mandatory requirement for the role is met.
- **Cleared, due soon** – met, but something expires within 30 days (or a "once employed" item is still to do).
- **Not cleared** – a mandatory requirement is missing, expired or still awaiting verification.
- **Partly cleared** – cleared for some roles but not others.

## Coming next
Staff web app (sign in, add qualifications, Digital ID) on Cloudflare Workers.
