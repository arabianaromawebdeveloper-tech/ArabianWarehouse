CREATE TABLE IF NOT EXISTS scan_session_task_events (
  id UUID PRIMARY KEY,
  client_request_id UUID NULL UNIQUE,
  scan_session_id UUID NOT NULL REFERENCES scan_sessions(id) ON DELETE RESTRICT,
  portal_slot INTEGER NOT NULL REFERENCES portals(slot_number) ON DELETE RESTRICT,
  portal_name_snapshot TEXT NOT NULL,
  portal_code_snapshot TEXT NOT NULL,
  task_status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (task_status = 'COMPLETED'),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 1 AND 1000),
  remarks TEXT NOT NULL DEFAULT '' CHECK (char_length(remarks) <= 2000),
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_user_id_snapshot TEXT NOT NULL,
  actor_display_name_snapshot TEXT NOT NULL DEFAULT '',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_events_session_recorded
  ON scan_session_task_events (scan_session_id, recorded_at DESC, id);

CREATE INDEX IF NOT EXISTS idx_task_events_recorded_desc
  ON scan_session_task_events (recorded_at DESC, id);

DROP TRIGGER IF EXISTS trg_scan_session_task_events_append_only ON scan_session_task_events;
CREATE TRIGGER trg_scan_session_task_events_append_only
  BEFORE UPDATE OR DELETE ON scan_session_task_events
  FOR EACH ROW
  EXECUTE FUNCTION reject_append_only_mutation();

CREATE UNIQUE INDEX IF NOT EXISTS idx_scan_sessions_unique_manifest
  ON scan_sessions (manifest_id);
