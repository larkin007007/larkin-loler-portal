# LOLER Inspection Portal — application

Next.js 16 (App Router, TypeScript strict) per spec Ch.11. This supersedes the
earlier Flutter prototype (`/home/user/flutter_app`) — Ch.11 lists SQLite under
"Consciously rejected" and the chosen stack is Next.js + Postgres.

## Run

    npm install
    bash tools/serve.sh     # Next on 3100 (internal) + proxy on 5060 (public)

## Why the proxy

Next.js refuses port 5060: `get-reserved-port.ts` carries the WHATWG port-
blocking list, and 5060 is on it ("reserved for sip"). `next start -p 5060`
exits with `Bad port`. The sandbox only exposes 5060, so the app listens on
3100 and `tools/preview_proxy.py` owns 5060. The proxy adds the no-cache header
set the preview edge needs and relaxes `X-Frame-Options` for the sandbox iframe
(next.config.mjs keeps `DENY` for production).

## Security model

The app connects as `loler_connector`: LOGIN, NOINHERIT, no privileges of its
own, not superuser, no BYPASSRLS. A connection starts with zero data access and
must `SET LOCAL ROLE` into one of:

  loler_auth  pre-auth only — SELECT on users/web_sessions/organisations,
              INSERT on login_attempts. No privilege on any tenant data table.
  loler_app   the RLS-subject role. Every tenant table is ENABLEd *and FORCEd*
              with a policy keyed on current_setting('app.organisation_id').
              Missing context => current_org() is NULL => zero rows.

See `/home/user/loler/db/roles.sql` and `db/migrations/003-auth-lookup-policy.sql`.
