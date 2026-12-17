-- ===========================================================================
--  005 — sequence grants for tables added after the initial blanket grant.
--
--  What went wrong
--  ---------------
--  `setup.sh` ran:
--
--      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES    IN SCHEMA public TO loler_app;
--      GRANT USAGE, SELECT                  ON ALL SEQUENCES IN SCHEMA public TO loler_app;
--
--  `ALL TABLES` / `ALL SEQUENCES` means *the ones that exist right now*. The
--  tables in migration 004 (`sync_events`, `upload_sessions`, `access_requests`)
--  were created afterwards, so their sequences were never granted. The visible
--  symptom was a photo upload completing and then returning a 500:
--
--      ERROR: permission denied for sequence sync_events_id_seq   (SQLSTATE 42501)
--
--  That is a nasty class of bug — the write that fails is the audit row, so the
--  data lands but the trail does not. Better to make it impossible.
--
--  The fix
--  -------
--  ALTER DEFAULT PRIVILEGES, so anything created later in this schema is
--  granted automatically. Note that default privileges apply to objects created
--  by the role that ran ALTER DEFAULT PRIVILEGES — here `postgres`, which is who
--  runs migrations. If migrations ever move to a different role, re-run this.
-- ===========================================================================

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO loler_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO loler_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO loler_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO loler_app;

-- `loler_auth` needs the same for `login_attempts` if another serial table is
-- ever added to its small surface; it gets explicit grants per table instead,
-- because that role's privilege set is deliberately tiny and reviewed.
