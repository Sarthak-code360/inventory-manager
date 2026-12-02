# Contributing

Thanks for your interest in improving the Inventory Management Dashboard.

## Getting started
```bash
npm install
cp .env.example .env     # set ADMIN_EMAIL and ADMIN_PASSWORD
npm run seed             # optional demo data
npm run dev              # web on http://localhost:5173
```

## Before opening a pull request
- `npm run typecheck` — no TypeScript errors
- `npm test` — all tests pass
- `npm run build` — the production build succeeds

## Guidelines
- Keep changes focused; one topic per pull request.
- Match the existing code style (the repo ships a `.editorconfig`).
- Add or update tests for behaviour changes.
- Never commit secrets — `.env` is git-ignored; use `.env.example` for new settings.

## Reporting bugs and ideas
Open an issue describing what you expected, what happened, and steps to reproduce.
For questions, use the repository's Discussions tab.
