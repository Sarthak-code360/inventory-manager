<div align="center">

# Inventory Management Dashboard

**A single, trustworthy record of every physical item in your office — what it is, where it's kept, who has it, and what's broken or running low.**

Free, open-source, and deployable on free tiers. Built with React, Express and PostgreSQL.

[**Live demo**](https://inventory-manager-phi-lime.vercel.app) · [Quick start](#quick-start) · [Deploy](#deploy-to-production-vercel--neon) · [Security](#security)

</div>

---

## Why

Offices lose time on three questions: *Where is it? Who has it? What's broken or about to run out?* This dashboard answers all three from one place. Items live in three category sheets (Electronics, Hardware, Office), each with a photo, a location, a buy-again link, and live counts. Every hand-out and return is logged, so "who has the third multimeter?" is one click, and the totals can never drift from reality.

## Highlights

- **Three category sheets** with auto-generated, never-reused IDs (`ELE-0001`, `HW-0001`, `OFF-0001`).
- **Photos from the device camera** — a live in-page camera on laptops and phones; images are auto-rotated, compressed, and stripped of GPS/EXIF before storage.
- **Live quantities you can trust** — *In use*, *Assigned to* and *Available* are computed from the assignments log, never typed. A database rule guarantees `In use + Not working ≤ Total` no matter what.
- **Issue & return tracking** with a person lookup, and a recipient picker that merges your **People** list and sign-in **Users** in one search.
- **Overview** with stat tiles, a stock-by-category chart, a "needs attention" list, and a global item search across all categories.
- **Search, filter and sort** every sheet; red at 0 available, amber when something's not working, red rows for missing info.
- **Role-based access** (Admin / Editor / Viewer) enforced on the server, plus a hidden owner account seeded only from config.
- **CSV export** of every sheet; **mobile-first** UI; **full audit log** of every change.

## Screenshots

**Overview** — stat tiles, stock-by-category chart, needs-attention list, and a global item search.

![Overview](docs/overview.png)

**Category sheet (Hardware)** — every item with its photo, ID, location, who holds it, and live availability; search, quick filters and sort.

![Hardware category sheet](docs/items.png)

**Lists** — the master Locations and People that feed the dropdowns; new locations typed on an item are added here automatically.

![Lists — locations and people](docs/issue.png)

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | React 19, React Router, TanStack Query, Vite, hand-rolled CSS (no UI kit) |
| Backend | Node.js, Express 5, Zod validation, scrypt auth, Sharp image processing |
| Database | PostgreSQL (Neon in production; embedded PGlite for zero-setup local dev) |
| Tests | Vitest + Supertest — every acceptance criterion, plus permissions, concurrency and security |
| Hosting | Vercel (serverless API + static web) + Neon; also runs on Render/Railway/Docker |

## Roles

| | Viewer | Editor | Admin |
|---|:-:|:-:|:-:|
| View, search, filter, export CSV | ✓ | ✓ | ✓ |
| Add / edit items and photos | | ✓ | ✓ |
| Issue items and record returns | | ✓ | ✓ |
| Change stock (receive, repair, discard, used-up, stock-take) | | ✓ | ✓ |
| Archive, restore and delete items | | ✓ | ✓ |
| Add / edit locations and people | | ✓ | ✓ |
| Delete list entries, manage users | | | ✓ |

A separate **owner** account (seeded from `DEV_EMAIL` / `DEV_PASSWORD`) sits above admin, is managed only through configuration, and never appears in the app.

## Quick start

Requires Node.js 22.9+. No database to install — without `DATABASE_URL`, an embedded PostgreSQL is stored in `./data`.

```bash
npm install
cp .env.example .env     # set ADMIN_EMAIL and ADMIN_PASSWORD (10+ chars)
npm run seed             # optional: demo locations, people, items and photos
npm run dev              # web on http://localhost:5173
```

Sign in with the admin credentials from your `.env` (if left blank, a temporary password is printed to the log on first start).

- **Test on your phone:** `npm run dev:mobile`, then open the `Network:` URL it prints.
- **Production build locally:** `npm run build && npm start` → http://localhost:3000
- **Run the tests:** `npm test`

## Deploy to production (Vercel + Neon)

Serverless API + static web app on Vercel, with a free Neon PostgreSQL database.

**1. Database.** At [neon.tech](https://neon.tech), create a project and copy the **pooled** connection string (host contains `-pooler`).

**2. Project.** Push to GitHub and import at [vercel.com](https://vercel.com) → *Add New → Project* (it reads `vercel.json` automatically), **or** deploy straight from your machine with `npx vercel --prod`.

**3. Environment variables** (Production):

| Name | Value |
|---|---|
| `DATABASE_URL` | the Neon pooled string |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | the first admin your team uses |
| `DEV_EMAIL` / `DEV_PASSWORD` | the hidden owner account (use a different email) |
| `PG_POOL_MAX` | `1` |

On Vercel, `NODE_ENV` is set to `production` automatically. Database tables are created on the first request.

**4. Verify.** `https://<your-app>/api/health` → `{"ok":true}`, then sign in as the admin (you'll set a new password).

> **Staying free:** photos are shrunk before upload and stored compressed (~0.1–0.3 MB each), so Neon's free 0.5 GB holds several thousand item photos. Serverless uploads are capped at ~4.5 MB, which the in-browser shrink stays well under.

### Other hosts
- **Render / Railway / any Node host:** `npm run build` then `npm start`; set the same env vars and `TRUST_PROXY=1`.
- **Docker:** `docker build -t inventory .` then run with `-v inventory-data:/data` and the env vars above. Without `DATABASE_URL` it uses an embedded PostgreSQL on the volume.

### Backups
Neon offers point-in-time restore on the free tier (`pg_dump "$DATABASE_URL" > backup.sql` also works), and you can export every sheet to CSV at any time.

## Security

- scrypt-hashed passwords; sessions are random 256-bit tokens stored hashed, delivered as `HttpOnly`, `SameSite=Lax`, `__Host-` secure cookies with absolute and idle expiry. Logout, password change, deactivation and role change revoke sessions immediately.
- CSRF protection (custom header + Origin check), strict Content-Security-Policy, HSTS, and clickjacking protection.
- Login rate limiting and constant-time login to prevent account enumeration.
- All input validated with Zod; all SQL parameterised; uploads decoded and re-encoded (non-images rejected); CSV export neutralises spreadsheet formula injection.
- First sign-in requires setting a new password; every change is recorded in an audit log with user and IP.

## Project layout

```
src/server/   Express API — routes, db (migrations + queries), auth, images, validation
src/client/   React app — pages, components, hooks
src/shared/   Types shared by client and server
src/scripts/  Demo-data seeder (runs only on an empty inventory)
api/          Vercel serverless entry
tests/        API tests (Vitest + Supertest)
```

## License

MIT — see [LICENSE](LICENSE). Use it, change it, deploy it.
