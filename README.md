# Inventory Management Dashboard

The office's single record of every physical item: what it looks like, where it is kept, where to buy more,
how many exist, who holds them, and what is broken. Built from *Inventory Management Dashboard: Requirements* (Dec 1, 2026).

100% free and open-source stack: Node.js + Express + PostgreSQL + React. Runs on free hosting tiers.

## Features (mapped to the requirements)

| Requirement | Where |
|---|---|
| Three category sheets (ELE-, HW-, OFF-) with all ten item fields in order | Electronics / Hardware / Office tabs |
| Auto Item IDs, unique and **never reused** | Per-category counters in the DB; items can be archived, never deleted |
| 60 × 60 thumbnail, click opens the full photo; photo taken with the device camera | “📷 Take photo” opens a live camera (laptop or phone, front/back switch); photos auto-rotated, resized and **stripped of GPS/EXIF** |
| Location in office, Room / Rack / Shelf / Bin | Typed freely (with suggestions); new places are added to Lists → Locations automatically |
| Procurement link must be `https://`, opens in a new tab | Validated in the browser, the API and a DB constraint |
| In use, Assigned to (“Rahul (1), Priya (1)”), Available calculated, never typed | Computed live from the Assignments log |
| Assignments log: every issue and return; person lookup | Assignments tab — pick a person to see what they hold now. The issue picker lists People **and** sign-in Users together; issuing to a user adds them as a recipient automatically |
| Summary: per-category totals, 0-available list, not-working list | Summary tab (built from the same rows as the sheets, so totals always match) |
| Search, filter (location, assigned to, Available = 0, Not working > 0), sort any column | Every sheet; sticky header + sticky Item ID column |
| Available red at 0, Not working amber above 0, incomplete rows red | Sheet styling |
| Admin / Editor / Viewer roles | Enforced on the server for every request (not just hidden buttons) |
| Validation rules 1–7 | Rule 1 is also enforced by a database trigger, so no code path can break it |
| Download as CSV | Every sheet, Assignments, Summary, Lists |
| Works on phones | Sheets become cards, filters fold behind one button, dialogs open as bottom sheets |

### Decisions made on the open questions
- **Platform:** a custom web dashboard; every sheet downloads as `.csv`.
- **3D printing items** → Hardware. **Test equipment** (multimeters, soldering stations) → Electronics. Both are just the category you pick when adding; nothing is hard-coded.
- **Consumables:** an item can be marked *Consumable*. Consumables are not issued/returned; the inventory owner records “Consumable used up”, which lowers Total.
- **Per-unit serial numbers, Min stock / Unit cost, reorder alerts:** not in v1 (out of scope per the doc).
- **Roles:** the first admin is created from `ADMIN_EMAIL` / `ADMIN_PASSWORD`; the admin then adds editors and viewers under **Users**.

### Who can do what
| | Viewer | Editor | Admin (inventory owner) |
|---|:-:|:-:|:-:|
| View, search, filter, download CSV | ✓ | ✓ | ✓ |
| Add items, edit details and photos | | ✓ | ✓ |
| Issue items and record returns (incl. returned broken) | | ✓ | ✓ |
| Stock changes: new stock, mark broken, repaired, thrown away, used up, stock-take correction | | ✓ | ✓ |
| Archive / restore items, and delete items | | ✓ | ✓ |
| Add / edit locations and people (Lists) | | ✓ | ✓ |
| Delete list entries, manage users | | | ✓ |
| Delete items, users, mistaken assignment records, unused people/locations | | | ✓ |

“Only the inventory owner changes quantities”: editors set the starting quantity when they add an item and record issues/returns, but
Total and Not working are otherwise changed only by the admin through **Change stock**, and every change is logged with who/when/why
(see an item’s *Stock history*).

## Security
- Passwords hashed with scrypt; sessions are random 256-bit tokens stored hashed in the DB, sent as `HttpOnly`, `SameSite=Lax`,
  `Secure` (`__Host-`) cookies, with absolute (7 days) and idle (24 h) expiry. Logout, password change, deactivation and role
  change revoke sessions immediately.
- CSRF protection (required custom header + Origin check), strict Content-Security-Policy, HSTS, clickjacking protection.
- Login rate limiting (10 failures / 15 min / IP) and a general API rate limit; constant-time login to prevent account enumeration.
- All input validated with zod on the server; all SQL parameterised; uploads decoded and re-encoded (non-images rejected).
- CSV export neutralises spreadsheet formula injection.
- New users and password resets get a one-time temporary password and must choose their own on first sign-in.
- An audit log table records every change with user and IP.

## Run locally

Needs Node.js 22.9+. No database install needed — without `DATABASE_URL`, an embedded PostgreSQL (PGlite) is stored in `./data`.

```bash
npm install
cp .env.example .env        # set ADMIN_EMAIL and ADMIN_PASSWORD (10+ chars)
npm run seed                # optional: demo locations, people, items and photos
npm run dev                 # web on http://localhost:5173, API on :3000
```

**On your phone (same Wi-Fi):** run `npm run dev:mobile` and open the `Network:` address it prints.
Browsers only allow the live camera on `https://` or `localhost`; over plain `http://192.168…` the
**Take photo** button opens the phone's own camera app instead, which works just as well. Once deployed (https), the live camera works everywhere.

If you leave `ADMIN_EMAIL`/`ADMIN_PASSWORD` empty, a temporary admin password is printed in the log on first start.

Production build: `npm run build && npm start` → http://localhost:3000

Tests (`npm test`) cover every acceptance criterion in the requirements, plus permissions, concurrency and security checks.

## Deploy to production (Vercel + Neon)

The app runs on Vercel as a serverless function (the API) plus static files (the web app), with a
free Neon PostgreSQL database. Everything below is free-tier.

### 1. Create the database (Neon)
1. Sign up at <https://neon.tech> and create a project.
2. Copy the **pooled** connection string (the one whose host contains `-pooler`), e.g.
   `postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require`.
   The pooled string matters on serverless.

### 2. Push the code to GitHub
```bash
git add -A
git commit -m "Inventory dashboard"
git branch -M main
git remote add origin https://github.com/<you>/<repo>.git
git push -u origin main
```

### 3. Import the project on Vercel
1. At <https://vercel.com> choose **Add New -> Project** and pick the repo. It reads `vercel.json`,
   so leave the build settings as detected (build command `npm run build:client`, output `dist/client`).
2. Add these **Environment Variables** (Settings -> Environment Variables), all for *Production*:

   | Name | Value | Who it makes |
   |------|-------|--------------|
   | `DATABASE_URL` | the Neon pooled string from step 1 | — |
   | `ADMIN_EMAIL` | the inventory owner's email | the first **admin** |
   | `ADMIN_PASSWORD` | a long password (10+ chars) | its temporary password |
   | `ADMIN_NAME` | e.g. `Inventory Owner` | its display name |
   | `DEV_EMAIL` | **your** private email (different from ADMIN_EMAIL) | the hidden **owner** account |
   | `DEV_PASSWORD` | a long password (10+ chars) | the owner's password |
   | `NODE_ENV` | `production` | — |
   | `PG_POOL_MAX` | `1` | keeps serverless within Neon's limits |

   `ADMIN_*` is the account your staff see and use. `DEV_*` is the owner account — it has full
   access (above admin), is created only from these variables, and never appears in the app's Users
   screen. To disable it, leave `DEV_EMAIL` blank. To change its password later, change `DEV_PASSWORD`
   and redeploy.
3. Click **Deploy**. The database tables are created automatically on the first request.
4. Open the deployment URL and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`. The admin is asked to
   set a new password, then adds editors and viewers under **Users**, and locations and people under
   **Lists**.

### Verify it is production-ready
After the first deploy, check:
- `https://<your-app>/api/health` returns `{"ok":true}`.
- Signing in as the admin works and the admin is prompted to change the temporary password.
- Signing in with `DEV_EMAIL` works and shows the owner account under Users; signing in as the admin
  does **not** show it.
- Add an item with a photo, issue it to a person, and record a return.
- Download a CSV from any sheet.

**Photos and staying free:** photos are shrunk in the browser before upload and stored compressed
(~0.1-0.3 MB each), so a free Neon database (0.5 GB) holds several thousand item photos. Serverless
uploads are also capped at ~4.5 MB, which the in-browser shrink keeps well under.

### Other hosts
- **Render / Railway / any Node host:** run `npm run build` then `npm start`; set the same environment
  variables. Set `TRUST_PROXY=1` behind their proxy.
- **Docker (self-hosted):** `docker build -t inventory .` then
  `docker run -d -p 3000:3000 -v inventory-data:/data -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... -e DEV_EMAIL=... -e DEV_PASSWORD=... inventory`.
  Without `DATABASE_URL` it uses an embedded PostgreSQL stored in the `/data` volume.

### Backups
- Neon has point-in-time restore on the free tier; also `pg_dump "$DATABASE_URL" > backup.sql`.
- Any time: download the CSVs from each sheet.

## Project layout
```
src/server/        Express API (routes/, db/ migrations + queries, auth, images, validation)
src/client/        React app (pages/, components/)
src/shared/        Types shared by both
src/scripts/seed.ts  Demo data loader (only runs on an empty inventory)
tests/             API tests (Vitest + Supertest, in-memory Postgres)
```
