ALTER TABLE scan_session_task_events
  ADD COLUMN IF NOT EXISTS actor_display_name_snapshot TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS remarks TEXT NOT NULL DEFAULT '' CHECK (char_length(remarks) <= 2000);

ALTER TABLE scan_session_task_events
  DROP CONSTRAINT IF EXISTS scan_session_task_events_task_status_check;

-- Use NOT VALID so existing append-only historical rows remain untouched while all new inserts require COMPLETED.
ALTER TABLE scan_session_task_events
  ADD CONSTRAINT scan_session_task_events_task_status_check
  CHECK (task_status = 'COMPLETED') NOT VALID;
