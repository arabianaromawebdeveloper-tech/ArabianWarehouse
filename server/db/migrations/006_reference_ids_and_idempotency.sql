-- Migration 006: Daily atomic Reference IDs (`AMZ20261205UNIQUE001`) and upload idempotency
-- Safe on both fresh and production databases: temporarily drops append-only update triggers only
-- during backfill, preserves all existing UUID PKs/FKs and historical records, and restores triggers.

CREATE TABLE IF NOT EXISTS daily_reference_counters (
  prefix TEXT NOT NULL CHECK (prefix ~ '^[A-Z0-9]{2,8}$'),
  report_date DATE NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (prefix, report_date)
);

ALTER TABLE manifest_uploads
  ADD COLUMN IF NOT EXISTS reference_id TEXT NULL;

ALTER TABLE manifest_uploads
  ADD COLUMN IF NOT EXISTS client_request_id UUID NULL;

ALTER TABLE scan_sessions
  ADD COLUMN IF NOT EXISTS reference_id TEXT NULL;

ALTER TABLE export_logs
  ADD COLUMN IF NOT EXISTS reference_id TEXT NULL;

ALTER TABLE scan_session_task_events
  ADD COLUMN IF NOT EXISTS reference_id TEXT NULL;

-- Temporarily lift append-only / lifecycle UPDATE triggers to backfill existing rows cleanly.
DROP TRIGGER IF EXISTS trg_manifest_uploads_append_only ON manifest_uploads;
DROP TRIGGER IF EXISTS trg_scan_sessions_guard ON scan_sessions;
DROP TRIGGER IF EXISTS trg_export_logs_append_only ON export_logs;
DROP TRIGGER IF EXISTS trg_scan_session_task_events_append_only ON scan_session_task_events;

CREATE OR REPLACE FUNCTION resolve_portal_reference_prefix_sql(
  p_code TEXT,
  p_name TEXT,
  p_slot INTEGER
) RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_combined TEXT := UPPER(COALESCE(p_code, '') || ' ' || COALESCE(p_name, ''));
  v_clean_code TEXT := REGEXP_REPLACE(UPPER(COALESCE(p_code, '')), '[^A-Z0-9]', '', 'g');
  v_clean_name TEXT := REGEXP_REPLACE(UPPER(COALESCE(p_name, '')), '[^A-Z0-9]', '', 'g');
  v_candidate TEXT;
BEGIN
  IF v_combined LIKE '%AMAZON%' THEN RETURN 'AMZ'; END IF;
  IF v_combined LIKE '%MYNTRA%' THEN RETURN 'MYN'; END IF;
  IF v_combined LIKE '%FLIPKART%' THEN RETURN 'FLP'; END IF;
  IF v_combined LIKE '%MEESHO%' THEN RETURN 'MSO'; END IF;
  IF v_combined LIKE '%AJIO%' THEN RETURN 'AJO'; END IF;
  IF v_combined LIKE '%NYKAA%' THEN RETURN 'NYK'; END IF;
  IF v_combined LIKE '%SHOPIFY%' THEN RETURN 'SHP'; END IF;
  IF v_combined ~ 'BLUE\s*DART' THEN RETURN 'BLD'; END IF;
  IF v_combined LIKE '%DELHIVERY%' THEN RETURN 'DLV'; END IF;

  IF v_clean_code ~ '^PORTAL[1-5]$' THEN
    RETURN 'PT' || SUBSTR(v_clean_code, 7, 1);
  END IF;

  IF v_clean_code <> '' AND v_clean_code NOT LIKE 'PORTAL%' THEN
    v_candidate := v_clean_code;
  ELSE
    v_candidate := v_clean_name;
  END IF;

  IF LENGTH(v_candidate) >= 3 THEN
    RETURN SUBSTR(v_candidate, 1, 3);
  ELSIF LENGTH(v_candidate) > 0 THEN
    RETURN RPAD(v_candidate, 3, COALESCE(p_slot::TEXT, 'X'));
  END IF;

  RETURN 'PT' || COALESCE(p_slot::TEXT, 'X');
END;
$$;

DO $$
DECLARE
  rec RECORD;
  v_prefix TEXT;
  v_seq INTEGER;
  v_ref TEXT;
BEGIN
  FOR rec IN
    SELECT id, portal_slot, portal_code_snapshot, portal_name_snapshot, report_date
    FROM manifest_uploads
    WHERE reference_id IS NULL
    ORDER BY report_date ASC, uploaded_at ASC, id ASC
  LOOP
    v_prefix := resolve_portal_reference_prefix_sql(
      rec.portal_code_snapshot,
      rec.portal_name_snapshot,
      rec.portal_slot
    );

    INSERT INTO daily_reference_counters (prefix, report_date, last_seq)
    VALUES (v_prefix, rec.report_date, 1)
    ON CONFLICT (prefix, report_date)
    DO UPDATE SET
      last_seq = daily_reference_counters.last_seq + 1,
      updated_at = NOW()
    RETURNING last_seq INTO v_seq;

    v_ref := v_prefix || TO_CHAR(rec.report_date, 'YYYYMMDD') || 'UNIQUE' || LPAD(v_seq::TEXT, 3, '0');

    UPDATE manifest_uploads
    SET reference_id = v_ref
    WHERE id = rec.id;
  END LOOP;
END $$;

UPDATE scan_sessions s
SET reference_id = m.reference_id
FROM manifest_uploads m
WHERE s.manifest_id = m.id
  AND s.reference_id IS NULL;

UPDATE export_logs x
SET reference_id = s.reference_id
FROM scan_sessions s
WHERE x.scan_session_id = s.id
  AND x.reference_id IS NULL;

UPDATE scan_session_task_events t
SET reference_id = s.reference_id
FROM scan_sessions s
WHERE t.scan_session_id = s.id
  AND t.reference_id IS NULL;

DROP FUNCTION IF EXISTS resolve_portal_reference_prefix_sql(TEXT, TEXT, INTEGER);

ALTER TABLE manifest_uploads
  ALTER COLUMN reference_id SET NOT NULL;

ALTER TABLE scan_sessions
  ALTER COLUMN reference_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_manifest_uploads_reference_id
  ON manifest_uploads (reference_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_manifest_uploads_client_request_id
  ON manifest_uploads (uploaded_by, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scan_sessions_reference_id
  ON scan_sessions (reference_id);

CREATE INDEX IF NOT EXISTS idx_export_logs_reference_id
  ON export_logs (reference_id);

CREATE INDEX IF NOT EXISTS idx_task_events_reference_id
  ON scan_session_task_events (reference_id);

-- Update session lifecycle guard to keep reference_id immutable too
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
    OR NEW.reference_id IS DISTINCT FROM OLD.reference_id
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

-- Re-enable strict append-only / lifecycle triggers
CREATE TRIGGER trg_manifest_uploads_append_only
  BEFORE UPDATE OR DELETE ON manifest_uploads
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER trg_scan_sessions_guard
  BEFORE UPDATE OR DELETE ON scan_sessions
  FOR EACH ROW
  EXECUTE FUNCTION guard_scan_sessions_lifecycle();

CREATE TRIGGER trg_export_logs_append_only
  BEFORE UPDATE OR DELETE ON export_logs
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER trg_scan_session_task_events_append_only
  BEFORE UPDATE OR DELETE ON scan_session_task_events
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();
