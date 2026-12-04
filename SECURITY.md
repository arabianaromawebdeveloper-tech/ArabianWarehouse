# Security Policy

## Reporting a Vulnerability

If you discover a security issue in ArabianScanner, **do not open a public GitHub issue** with exploit details or reproduction payloads against a live deployment.

Report suspected vulnerabilities privately through:
1. **GitHub Security Advisories** ("Report a vulnerability" on the repository's **Security** tab), or
2. Private direct contact with the repository maintainer.

Include steps to reproduce, affected files/endpoints, potential impact, and any suggested mitigation.

---

## Supported Deployment Assumptions

ArabianScanner is designed assuming **all** of the following production controls are enforced at deployment:

1. **HTTPS Everywhere:** Production traffic must terminate TLS (`https://`) so session cookies carry `Secure; HttpOnly; SameSite=Lax`, CSRF origin validation matches an explicit `https://` `APP_ORIGIN`, and mobile camera APIs (`navigator.mediaDevices.getUserMedia`) function safely.
2. **Database Role Separation:** Production deployments should run migrations using the schema-owner role (`MIGRATION_DATABASE_URL`, e.g., `arabian_migrator`) and run the HTTP server under the least-privilege runtime role (`DATABASE_URL`, e.g., `arabian_runtime`) defined in [server/db/roles.sql](./server/db/roles.sql).
3. **Database Append-Only Triggers:** Database triggers in [001_auth_and_portals.sql](./server/db/migrations/001_auth_and_portals.sql) and [002_manifests_scans_logs.sql](./server/db/migrations/002_manifests_scans_logs.sql) enforce immutability on `manifest_uploads`, `manifest_awbs`, `scan_events`, `account_audit_logs`, `export_logs`, `idempotency_records`, and `security_events`.
4. **Private Object Storage:** Manifest objects contain operational shipment data and must reside in a **private** bucket (`STORAGE_DRIVER=s3` with public access blocked) or protected private directory — never a public bucket.
5. **Reverse Proxy Header Hygiene:** Set `TRUST_PROXY=true` only when Fastify runs behind a trusted reverse proxy/load balancer that strips client-spoofed `X-Forwarded-For` and `X-Forwarded-Proto` headers.

---

## Secret Handling

- Never commit `.env` files, database passwords, S3 secret keys, TLS private keys, or backup archives to Git.
- Session tokens and one-time password reset tokens are generated via `crypto.randomBytes` and persisted strictly as SHA-256 hashes (`token_hash`); plaintext tokens are never stored server-side.
- Passwords are hashed using Node `crypto.scrypt` (`N=16384, r=8, p=1`) with per-password random 16-byte salts and verified with `crypto.timingSafeEqual`.
- Password values, session cookies, and reset tokens are redacted from Fastify Pino logs (`server/index.ts`).
- Clear `BOOTSTRAP_DEVELOPER_USER_ID`, `BOOTSTRAP_DEVELOPER_NAME`, and `BOOTSTRAP_DEVELOPER_PASSWORD` from your shell/environment immediately after running `node server-dist/cli/seed-developer.js`.

---

## Account & Access Responsibilities

- Provision separate named accounts for each warehouse operator (`USER`), operations supervisor (`ADMIN`), and platform engineer (`DEVELOPER`) rather than sharing credentials.
- Promptly deactivate user accounts on staff offboarding (`PATCH /api/admin/users/:id` with `isActive: false`, which immediately revokes active sessions).
- Use the single-use Admin/Developer password reset token flow rather than manually modifying database rows.
- Rotate database credentials and S3 IAM access keys periodically via your hosting secret manager.

---

## Known Security Limitations

1. **Per-Instance Rate Limiter (`server/auth/rateLimit.ts`):** Login and password-reset IP/user sliding windows are stored in-memory per Node process. Multi-instance horizontal scaling shares DB account lockouts (`failed_login_attempts` / `locked_until`), while IP sliding windows are per instance unless protected at an upstream WAF/proxy.
2. **Offline IndexedDB Outbox (`src/app/sync/outbox.ts`):** Scans queued while a device is offline are stored locally in browser IndexedDB partitioned by `userId` so pending events do not cross operator logins on a shared device. Anyone with physical access to an unlocked OS/browser profile on a warehouse device can inspect queued local browser storage.
3. **No Built-in SSO / MFA:** Authentication uses station-managed `User ID` + `scrypt` passwords; hardware/network VPN or zero-trust access controls are recommended where external exposure is not required.
