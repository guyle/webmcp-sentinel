-- Migration 0002 recreated audit_events (SQLite cannot ALTER a CHECK
-- constraint; drizzle-kit uses a create-new/copy/drop/rename strategy
-- instead). SQLite drops a table's triggers when the table itself is
-- dropped, so the append-only triggers from 0001 no longer exist on the
-- renamed table -- verified empirically, not assumed: the existing append-
-- only test suite (apps/server/test/db/append-only.test.ts) caught this
-- regression the moment migration 0002 was generated. Re-asserting them
-- here, and this must be the LAST statement any future migration that
-- recreates audit_events runs.
CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only: UPDATE is not permitted');
END;
--> statement-breakpoint
CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events is append-only: DELETE is not permitted');
END;
