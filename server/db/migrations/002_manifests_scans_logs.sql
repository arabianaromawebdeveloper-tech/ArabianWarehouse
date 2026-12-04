CREATE TABLE IF NOT EXISTS manifest_uploads (
  id UUID PRIMARY KEY,
  portal_slot INTEGER NOT NULL REFERENCES portals(slot_number) ON DELETE RESTRICT,
  portal_name_snapshot TEXT NOT NULL,
  portal_code_snapshot TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0),
  file_sha256 TEXT NOT NULL CHECK (file_sha256 ~ '^[a-f0-9]{64}$'),
  storage_driver TEXT NOT NULL CHECK (storage_driver IN ('s3', 'local-private')),
  storage_object_key TEXT NOT NULL UNIQUE,
  total_awbs INTEGER NOT NULL CHECK (total_awbs > 0),
  manifest_duplicates_ignored INTEGER NOT NULL DEFAULT 0 CHECK (manifest_duplicates_ignored >= 0),
  manifest_invalid_ignored INTEGER NOT NULL DEFAULT 0 CHECK (manifest_invalid_ignored >= 0),
  uploaded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  uploaded_by_user_id_snapshot TEXT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  report_date DATE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_manifest_uploads_date_portal
  ON manifest_uploads (report_date, portal_slot, uploaded_at DESC);

DROP TRIGGER IF EXISTS trg_manifest_uploads_append_only ON manifest_uploads;
CREATE TRIGGER trg_manifest_uploads_append_only
  BEFORE UPDATE OR DELETE ON manifest_uploads
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TABLE IF NOT EXISTS manifest_awbs (
  id BIGSERIAL PRIMARY KEY,
  manifest_id UUID NOT NULL REFERENCES manifest_uploads(id) ON DELETE RESTRICT,
  awb TEXT NOT NULL CHECK (awb ~ '^[A-Z0-9]+$'),
  line_order INTEGER NOT NULL CHECK (line_order >= 1),
  UNIQUE (manifest_id, awb)
);

CREATE INDEX IF NOT EXISTS idx_manifest_awbs_manifest_order
  ON manifest_awbs (manifest_id, line_order);

DROP TRIGGER IF EXISTS trg_manifest_awbs_append_only ON manifest_awbs;
CREATE TRIGGER trg_manifest_awbs_append_only
  BEFORE UPDATE OR DELETE ON manifest_awbs
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TABLE IF NOT EXISTS scan_sessions (
  id UUID PRIMARY KEY,
  manifest_id UUID NOT NULL REFERENCES manifest_uploads(id) ON DELETE RESTRICT,
  portal_slot INTEGER NOT NULL REFERENCES portals(slot_number) ON DELETE RESTRICT,
  portal_name_snapshot TEXT NOT NULL,
  portal_code_snapshot TEXT NOT NULL,
  report_date DATE NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_by_user_id_snapshot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED')),
  started_at TIMESTAMPTZ NULL,
  completed_at TIMESTAMPTZ NULL,
  completed_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scan_sessions_date_portal
  ON scan_sessions (report_date, portal_slot, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_sessions_user
  ON scan_sessions (created_by, created_at DESC);

CREATE OR REPLACE FUNCTION guard_scan_sessions_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'scan_sessions records cannot be deleted';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.manifest_id IS DISTINCT FROM OLD.manifest_id
    OR NEW.portal_slot IS DISTINCT FROM OLD.portal_slot
    OR NEW.portal_name_snapshot IS DISTINCT FROM OLD.portal_name_snapshot
    OR NEW.portal_code_snapshot IS DISTINCT FROM OLD.portal_code_snapshot
    OR NEW.report_date IS DISTINCT FROM OLD.report_date
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_by_user_id_snapshot IS DISTINCT FROM OLD.created_by_user_id_snapshot
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Historical scan_sessions snapshot columns are immutable';
  END IF;

  IF OLD.started_at IS NOT NULL AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'scan_sessions.started_at cannot be modified once set';
  END IF;

  IF OLD.status = 'COMPLETED' AND (
    NEW.status IS DISTINCT FROM OLD.status
    OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    OR NEW.completed_by IS DISTINCT FROM OLD.completed_by
  ) THEN
    RAISE EXCEPTION 'Completed scan_sessions cannot be reopened or altered';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scan_sessions_guard ON scan_sessions;
CREATE TRIGGER trg_scan_sessions_guard
  BEFORE UPDATE OR DELETE ON scan_sessions
  FOR EACH ROW
  EXECUTE FUNCTION guard_scan_sessions_lifecycle();

CREATE TABLE IF NOT EXISTS scan_session_items (
  id BIGSERIAL PRIMARY KEY,
  scan_session_id UUID NOT NULL REFERENCES scan_sessions(id) ON DELETE RESTRICT,
  awb TEXT NOT NULL CHECK (awb ~ '^[A-Z0-9]+$'),
  line_order INTEGER NOT NULL CHECK (line_order >= 1),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SCANNED')),
  first_scanned_at TIMESTAMPTZ NULL,
  first_scanned_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  UNIQUE (scan_session_id, awb)
);

CREATE INDEX IF NOT EXISTS idx_scan_items_session_status
  ON scan_session_items (scan_session_id, status);

CREATE OR REPLACE FUNCTION guard_scan_session_items_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'scan_session_items records cannot be deleted';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.scan_session_id IS DISTINCT FROM OLD.scan_session_id
    OR NEW.awb IS DISTINCT FROM OLD.awb
    OR NEW.line_order IS DISTINCT FROM OLD.line_order THEN
    RAISE EXCEPTION 'scan_session_items identity columns are immutable';
  END IF;

  IF OLD.status = 'SCANNED' AND (
    NEW.status IS DISTINCT FROM OLD.status
    OR NEW.first_scanned_at IS DISTINCT FROM OLD.first_scanned_at
    OR NEW.first_scanned_by IS DISTINCT FROM OLD.first_scanned_by
  ) THEN
    RAISE EXCEPTION 'SCANNED item cannot be reverted or reattributed';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scan_items_guard ON scan_session_items;
CREATE TRIGGER trg_scan_items_guard
  BEFORE UPDATE OR DELETE ON scan_session_items
  FOR EACH ROW
  EXECUTE FUNCTION guard_scan_session_items_lifecycle();

CREATE TABLE IF NOT EXISTS scan_events (
  id BIGSERIAL PRIMARY KEY,
  client_event_id UUID NOT NULL UNIQUE,
  scan_session_id UUID NOT NULL REFERENCES scan_sessions(id) ON DELETE RESTRICT,
  manifest_id UUID NOT NULL REFERENCES manifest_uploads(id) ON DELETE RESTRICT,
  portal_slot INTEGER NOT NULL REFERENCES portals(slot_number) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  user_id_snapshot TEXT NOT NULL,
  awb TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('accepted', 'duplicate', 'invalid', 'unknown')),
  reason TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('hid', 'camera')),
  client_captured_at TIMESTAMPTZ NOT NULL,
  server_recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scan_events_session_time
  ON scan_events (scan_session_id, server_recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_events_session_result
  ON scan_events (scan_session_id, result);

DROP TRIGGER IF EXISTS trg_scan_events_append_only ON scan_events;
CREATE TRIGGER trg_scan_events_append_only
  BEFORE UPDATE OR DELETE ON scan_events
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TABLE IF NOT EXISTS idempotency_records (
  client_event_id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scan_session_id UUID NOT NULL REFERENCES scan_sessions(id) ON DELETE RESTRICT,
  awb TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('hid', 'camera')),
  payload_hash TEXT NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  response_status INTEGER NOT NULL,
  response_body_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_idempotency_append_only ON idempotency_records;
CREATE TRIGGER trg_idempotency_append_only
  BEFORE UPDATE OR DELETE ON idempotency_records
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TABLE IF NOT EXISTS export_logs (
  id UUID PRIMARY KEY,
  scan_session_id UUID NOT NULL REFERENCES scan_sessions(id) ON DELETE RESTRICT,
  exported_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  exported_by_user_id_snapshot TEXT NOT NULL,
  export_type TEXT NOT NULL CHECK (export_type IN ('MISSING_CSV', 'FULL_SESSION_CSV', 'REPORT_CSV')),
  file_name TEXT NOT NULL,
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  exported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_export_logs_session
  ON export_logs (scan_session_id, exported_at DESC);

DROP TRIGGER IF EXISTS trg_export_logs_append_only ON export_logs;
CREATE TRIGGER trg_export_logs_append_only
  BEFORE UPDATE OR DELETE ON export_logs
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TABLE IF NOT EXISTS security_events (
  id BIGSERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARN', 'HIGH')),
  attempted_user_id TEXT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  detail_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_events_created
  ON security_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_events_severity
  ON security_events (severity, created_at DESC);

DROP TRIGGER IF EXISTS trg_security_events_append_only ON security_events;
CREATE TRIGGER trg_security_events_append_only
  BEFORE UPDATE OR DELETE ON security_events
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();
