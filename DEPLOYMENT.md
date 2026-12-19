# GALAXY INN POS — Deployment Guide

## 1. Environment Variables

Configure these environment variables in your Node.js hosting platform (or `.env` locally):

- `DATABASE_URL` — PostgreSQL connection string, e.g. `postgresql://user:password@host:5432/galaxy_inn_pos`
- `SESSION_SECRET` — Long random string used to sign administrator session tokens (`openssl rand -hex 32`)
- `PORT` — HTTP listening port (defaults to `3000`)
- `NODE_ENV` — Set to `production` in production deployments
- `DATABASE_SSL` — Optional; set to `require` when connecting to managed PostgreSQL providers that enforce TLS

## 2. Database Initialization

No manual SQL migrations are required. On server startup, `initDatabase()` executes an idempotent PostgreSQL initialization script (`src/db/pgSchema.ts`) using `CREATE TABLE IF NOT EXISTS` and seeds Accounting Division A, Accounting Division B, default settings, and expense categories without altering existing records.

## 3. Build & Run

```bash
npm install
npm run build
NODE_ENV=production npm start
```

## 4. Health & Readiness Endpoint

- `GET /api/health` returns HTTP `200` when the application and PostgreSQL connection pool are healthy (`SELECT 1`), or HTTP `503` if the database is unreachable.

## 5. First-Run Administrator Setup

1. Open the deployed URL in a browser.
2. Complete the **Initial Administrator Setup** form to create the central administrator account (passwords are hashed with `scrypt` and per-user random salts).
3. Once created, initial setup locks automatically and subsequent visits display the standard sign-in screen.
4. Rename Accounting Division A and Division B under **Settings** if desired.
