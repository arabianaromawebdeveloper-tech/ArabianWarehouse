CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION reject_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only and cannot be updated or deleted', TG_TABLE_NAME;
END;
$$;

CREATE OR REPLACE FUNCTION reject_row_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % cannot be physically deleted; use status deactivation instead', TG_TABLE_NAME;
END;
$$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE CHECK (user_id ~ '^[A-Za-z0-9._-]{3,32}$'),
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 80),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('USER', 'ADMIN', 'DEVELOPER')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until TIMESTAMPTZ NULL,
  created_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_upper_user_id ON users (UPPER(user_id));

DROP TRIGGER IF EXISTS trg_users_no_delete ON users;
CREATE TRIGGER trg_users_no_delete
  BEFORE DELETE ON users
  FOR EACH ROW
  EXECUTE FUNCTION reject_row_delete();

CREATE TABLE IF NOT EXISTS authentication_sessions (
  id UUID PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ NULL,
  revoked_reason TEXT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_active
  ON authentication_sessions (user_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  issued_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reset_tokens_user_unused
  ON password_reset_tokens (user_id, used_at, expires_at);

CREATE TABLE IF NOT EXISTS account_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  old_value_json JSONB NULL,
  new_value_json JSONB NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_audit_created
  ON account_audit_logs (created_at DESC);

DROP TRIGGER IF EXISTS trg_account_audit_append_only ON account_audit_logs;
CREATE TRIGGER trg_account_audit_append_only
  BEFORE UPDATE OR DELETE ON account_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TABLE IF NOT EXISTS portals (
  slot_number INTEGER PRIMARY KEY CHECK (slot_number BETWEEN 1 AND 5),
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{2,32}$'),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 64),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO portals (slot_number, code, name, is_active) VALUES
  (1, 'AMAZON', 'Amazon', TRUE),
  (2, 'PORTAL_2', 'Portal 2', FALSE),
  (3, 'PORTAL_3', 'Portal 3', FALSE),
  (4, 'PORTAL_4', 'Portal 4', FALSE),
  (5, 'PORTAL_5', 'Portal 5', FALSE)
ON CONFLICT (slot_number) DO NOTHING;

CREATE OR REPLACE FUNCTION guard_portals_fixed_slots()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Portal slots are permanently fixed at 1..5; cannot insert new slot';
  ELSIF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Portal slots are permanent and cannot be deleted';
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.slot_number IS DISTINCT FROM OLD.slot_number THEN
      RAISE EXCEPTION 'Portal slot_number is immutable';
    END IF;
    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Portal created_at is immutable';
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_portals_guard ON portals;
CREATE TRIGGER trg_portals_guard
  BEFORE INSERT OR UPDATE OR DELETE ON portals
  FOR EACH ROW
  EXECUTE FUNCTION guard_portals_fixed_slots();

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_config (key, value_json) VALUES
  ('station_timezone', '"Asia/Kolkata"'::jsonb),
  ('max_upload_bytes', '10485760'::jsonb),
  ('max_manifest_rows', '50000'::jsonb),
  ('session_ttl_hours', '12'::jsonb),
  ('lockout_threshold', '5'::jsonb),
  ('lockout_minutes', '15'::jsonb)
ON CONFLICT (key) DO NOTHING;
