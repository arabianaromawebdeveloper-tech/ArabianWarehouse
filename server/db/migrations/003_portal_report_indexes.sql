-- Supporting indexes for strictly scoped (portal_slot, report_date) Admin reports
CREATE INDEX IF NOT EXISTS idx_scan_items_session_order
  ON scan_session_items (scan_session_id, line_order ASC);

CREATE INDEX IF NOT EXISTS idx_scan_events_session_result_time
  ON scan_events (scan_session_id, result, server_recorded_at DESC);
