# ArabianScanner — Deployment & Free-Tier Trial Guide

## 1. Prerequisites
- **Node.js:** v20+ / v22+ / v24+ LTS
- **PostgreSQL:** PostgreSQL 15+ with TLS (`sslmode=require` or `verify-full`)
- **Private Object Storage:** S3-compatible private bucket with public access **disabled** (or explicit `ALLOW_LOCAL_STORAGE_IN_PRODUCTION=true` only on single-node persistent-disk VMs)
- **HTTPS Reverse Proxy / Host:** TLS 1.2+ required for `HttpOnly; Secure; SameSite=Lax` cookies, CSRF validation, and browser camera access (`getUserMedia`)

---

## 2. Database Role Separation & Migrations

Provision two distinct PostgreSQL roles before first deployment (see [server/db/roles.sql](./server/db/roles.sql)):
1. `arabian_migrator` — Schema owner used **only** for running SQL migrations (`MIGRATION_DATABASE_URL`) and initial bootstrap.
2. `arabian_runtime` — Least-privilege runtime role (`DATABASE_URL`). Cannot `UPDATE` or `DELETE` append-only audit/manifest/scan tables and cannot `INSERT` or `DELETE` `portals`.

Apply migrations and least-privilege grants:
```bash
npm ci
npm run build:server
export MIGRATION_DATABASE_URL="postgresql://arabian_migrator:REPLACE_PASSWORD@db-host:5432/arabian_scanner?sslmode=require"
node server-dist/cli/migrate.js
# Apply server/db/roles.sql as PostgreSQL owner/superuser
```

---

## 3. Protected One-Time Developer Bootstrap

No default credentials exist in source code. Run once during initial provisioning, then immediately clear any temporary bootstrap environment variables:
```bash
export BOOTSTRAP_DEVELOPER_USER_ID="DEV001"
export BOOTSTRAP_DEVELOPER_NAME="Lead Developer"
# Provide BOOTSTRAP_DEVELOPER_PASSWORD interactively when prompted (avoid putting passwords in shell history)
node server-dist/cli/seed-developer.js
unset BOOTSTRAP_DEVELOPER_USER_ID BOOTSTRAP_DEVELOPER_NAME BOOTSTRAP_DEVELOPER_PASSWORD
```

---

## 4. Production Build & Startup

Build frontend assets (`app-dist/`) and backend (`server-dist/`):
```bash
npm run build:app
npm run build:server
node server-dist/cli/start.js
```

When `NODE_ENV=production`, startup validation (`validateProductionConfig` in [server/config.ts](./server/config.ts)) fails fast unless:
- `DATABASE_URL` is configured.
- `APP_ORIGIN` is a valid non-localhost `https://` URL.
- `STORAGE_DRIVER=s3` with valid `https://` `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` (unless `ALLOW_LOCAL_STORAGE_IN_PRODUCTION=true` is explicitly opted into for persistent local disks).

See [.env.example](./.env.example) for the complete variable reference.

---

## 5. HTTPS, Reverse Proxy & Cookies

- Terminate TLS at your reverse proxy or platform edge, forwarding `X-Forwarded-Proto: https` and `X-Forwarded-For` cleanly with `TRUST_PROXY=true`.
- Fastify serves `/api/*` and, when `app-dist/` is present, serves the compiled SPA on `/*`.
- Session cookies (`SESSION_COOKIE_NAME`, default `arabian_session`) are issued with `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Security response headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self), microphone=()`, and `Strict-Transport-Security`) are set by Fastify (`server/index.ts`).

---

## 6. Health Checks, Backups & Recovery

- **Liveness:** `GET /api/health` -> `200 OK`
- **Readiness:** `GET /api/ready` -> `200 OK` when PostgreSQL responds, `schema_migrations >= 2`, and private object storage passes health/write/HEAD verification (otherwise `503`).
- **Backups:**
  - Enable automated PostgreSQL snapshots / `pg_dump` exports (note free managed Postgres tiers often provide **zero automated PITR backups**; schedule an external encrypted `pg_dump` to private storage during trial if retention matters).
  - Enable bucket versioning on your private S3-compatible bucket so stored `manifests/*` objects remain recoverable alongside PostgreSQL `manifest_uploads` metadata.

---

## 7. Free-Tier Trial Hosting Considerations (Provider-Neutral)

Because free-tier offerings change and frequently impose sleep/cold-start, storage, or billing-card requirements, verify current terms directly with any provider before provisioning. Typical split architecture for Fastify + PostgreSQL + Private S3 storage:

1. **Application Runtime (Fastify + `app-dist/` SPA):**
   - Requires a persistent Node.js server runtime (or container) rather than static-only serverless functions because ArabianScanner uses multipart file parsing, Fastify hooks, and PGlite/Postgres pooling.
   - Common trial options include PaaS web services (e.g., Render Free web services, Koyeb Free/Hobby instances, Railway trial credits, Fly.io pay-as-you-go free allowances).
   - **Important trial caveats:** Free web tiers commonly spin down to sleep after ~15 minutes of inactivity (causing ~15–60s cold starts on the first scan after idle), limit outbound bandwidth/monthly hours, and wipe ephemeral container disks on restart — which is why **`STORAGE_DRIVER=s3` is mandatory by default in production**.
2. **Managed PostgreSQL:**
   - Dedicated free/trial managed Postgres providers (e.g., Neon Free, Supabase Free, Render Free Postgres, Aiven Free) typically offer ~0.5 GB storage, connection limits, sleep-on-idle, and/or **expiry/deletion after 30–90 days of inactivity or trial expiration**. Avoid storing unbacked production history on expiring free databases.
3. **Private S3-Compatible Object Storage:**
   - Cloudflare R2 (free allowance up to 10 GB storage / limited monthly Class A & B operations, usually requires a payment card on file), Backblaze B2 (10 GB free tier), or self-hosted MinIO on a persistent volume.
   - Always keep **Public Access Blocked** and create an IAM token scoped strictly to that single bucket.
