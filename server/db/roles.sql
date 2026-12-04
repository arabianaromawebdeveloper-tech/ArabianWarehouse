-- Production least-privilege role separation template for PostgreSQL.
-- Apply as database superuser/owner during provisioning after creating roles:
--   CREATE ROLE arabian_migrator WITH LOGIN PASSWORD '...';
--   CREATE ROLE arabian_runtime WITH LOGIN PASSWORD '...';
-- Ensure arabian_runtime does NOT own tables (cannot bypass triggers or ALTER/DROP).

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM arabian_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM arabian_runtime;

GRANT USAGE ON SCHEMA public TO arabian_runtime;
GRANT SELECT, INSERT, UPDATE ON
  users,
  authentication_sessions,
  password_reset_tokens,
  app_config,
  scan_sessions,
  scan_session_items
TO arabian_runtime;

GRANT SELECT, UPDATE ON portals TO arabian_runtime;

GRANT SELECT, INSERT ON
  account_audit_logs,
  manifest_uploads,
  manifest_awbs,
  scan_events,
  idempotency_records,
  export_logs,
  security_events,
  scan_session_task_events,
  schema_migrations
TO arabian_runtime;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO arabian_runtime;
