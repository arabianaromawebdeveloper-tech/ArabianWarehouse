# ArabianScanner

ArabianScanner is a multi-portal AWB (air waybill) manifest scanning and parcel reconciliation web application with role-based operational dashboards, offline outbox synchronization, and immutable manifest/audit records.

---

## Architecture Overview

- **Frontend (`src/app/`):** React 19 + TypeScript + Vite SPA serving three role-gated workspaces:
  - `/scanner` — **USER** warehouse operations terminal (portal selection, CSV/TXT/XLSX manifest upload, USB/Bluetooth HID keyboard-wedge capture, mobile camera barcode decoding via `@ericblade/quagga2`, synchronized Web Audio + Speech feedback, IndexedDB offline scan outbox, session completion, and CSV exports).
  - `/admin` — **ADMIN / DEVELOPER** operations dashboard (overview metrics, expandable five-portal reports navigation across Daily Operations / AWB Reports / Scan History, Original AWB List & persisted Scan Event workspaces, session inspection, authorized original manifest download, user provisioning, portal slot configuration 1–5, and audit logs).
  - `/developer` — **DEVELOPER** diagnostics & security console (runtime health/migrations, security events, login/session/upload configuration).
- **Backend (`server/`):** Fastify 5 HTTP API (`server/index.ts`, `server/cli/start.ts`) with PostgreSQL (`pg`) in production and embedded PGlite (`@electric-sql/pglite`) fallback in local development/test modes when `DATABASE_URL` is omitted.
- **Private Object Storage (`server/storage/objectStorage.ts`):** Write-once raw manifest storage via S3-compatible private buckets (AWS Signature V4 `PUT`/`GET`/`HEAD`) or local private directory (`0700`/`0600` permissions) in development.
- **Core Scanner Library (`src/use-barcode-scanner.ts`, `src/use-barcode-camera.ts`, `src/scan-session.ts`):** Framework-agnostic HID burst detector, centered-band Quagga2 camera hook, and frame-noise scan-session dedupe engine.

---

## Role Model & Access Boundaries

- **USER:** Active portal selection, manifest upload (write-once; non-deletable and non-replaceable), HID/camera AWB scanning, offline outbox sync, session completion, and own-session `MISSING_CSV` / `FULL_SESSION_CSV` exports.
- **ADMIN:** User account lifecycle (`USER` and `ADMIN` only — blocked from creating/editing/resetting `DEVELOPER` accounts), portal slot `1..5` management (permanent 5 slots), portal-wise and daily operational reports, session inspection, authorized original manifest downloads (non-deletable), and audit logs.
- **DEVELOPER:** Full system diagnostics, security event stream, operational config (`station_timezone`, upload limits, lockout/session TTL), plus read access to Admin operational panels.

No public self-registration exists; all accounts are created by an authenticated **ADMIN** or **DEVELOPER**.

---

## Local Development Setup

### Prerequisites
- Node.js 20+ / 22+ / 24+ LTS
- PostgreSQL 15+ (optional locally; if `DATABASE_URL` is unset and `NODE_ENV !== "production"`, the backend uses local PGlite storage)

### 1. Install dependencies & configure environment

```bash
npm install
cp .env.example .env
```

Review `.env` and keep defaults for local development (`NODE_ENV=development`, `STORAGE_DRIVER=local-private`). Never commit `.env`.

### 2. Run database migrations & bootstrap first DEVELOPER account

```bash
npm run db:migrate
```

Create the initial `DEVELOPER` account (interactive prompt or one-time environment variables; **no default credentials exist in source**):

```bash
npm run db:seed-developer
```

Remove any temporary `BOOTSTRAP_DEVELOPER_*` environment variables immediately after seeding.

### 3. Run backend & frontend

Terminal 1 (Fastify API on `http://localhost:4000`):

```bash
npm run dev:server
```

Terminal 2 (Vite HTTPS dev server on `https://localhost:5173`, proxying `/api` to `http://localhost:4000`):

```bash
npm run dev:app
```

Open `https://localhost:5173` (HTTPS is enabled locally via `@vitejs/plugin-basic-ssl` so mobile camera APIs work in browsers).

---

## Scripts Reference

| Script | Purpose |
| --- | --- |
| `npm run dev:app` | Start Vite dev server (HTTPS with `/api` proxy) |
| `npm run dev:server` | Compile `server/` to `server-dist/` and start Fastify API |
| `npm run typecheck` | Typecheck frontend + scanner library (`tsc --noEmit`) |
| `npm run typecheck:server` | Typecheck Fastify backend (`tsconfig.server.json`) |
| `npx biome lint src server tests` | Run Biome static lint checks |
| `npm test` | Run complete Vitest suite (unit, UI `jsdom`, PGlite server integration) |
| `npm run build` | Build scanner hook library to `dist/` (`tsup`) |
| `npm run build:app` | Build frontend SPA to `app-dist/` (`vite build`) |
| `npm run build:server` | Compile backend to `server-dist/` |
| `npm run db:migrate` | Build server CLI and apply SQL migrations |
| `npm run db:seed-developer` | Interactive CLI bootstrap for first `DEVELOPER` account |

---

## Testing Notes

Run all automated tests sequentially or via `npm test`:

```bash
npm run typecheck
npm run typecheck:server
npx biome lint src server tests
npm test
npm run build:app
npm run build:server
```

See [DEPLOYMENT.md](./DEPLOYMENT.md) for production & free-tier trial deployment setup and [SECURITY.md](./SECURITY.md) for security controls and vulnerability reporting.
