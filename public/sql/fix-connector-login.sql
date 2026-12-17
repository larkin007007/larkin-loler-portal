-- ===========================================================================
--  FIX — loler_connector was left NOLOGIN by the 1-roles.sql card.
--
--  One line. Run in the SQL Editor, press Run, expect
--  "Success. No rows returned".
--
--  WHY: the ALTER block in 1-roles.sql had the connector's attributes written
--  as `NOINHERIT NOLOGIN`. The connector is the only role the application
--  connects as, so NOLOGIN means no connection is possible at all — and the
--  failure is silent and misleading: PostgreSQL reports
--  "password authentication failed for user loler_connector", which points at
--  the password, not at the attribute. The password is fine.
--
--  1-roles.sql is corrected (it now says LOGIN NOINHERIT and asserts it), and
--  your database only needs this one statement.
--
--  Safe to run more than once.
-- ===========================================================================

ALTER ROLE loler_connector LOGIN NOINHERIT;
