# Deploying the LOLER portal

Written against spec Ch.11, Ch.20, Ch.21, Ch.22. This is the checklist; the
reasons behind each step are in the spec and are not repeated in full here.

**Trial on Supabase Free is fine. Two things must be true before you do.**

---

## The 10-minute version

1. Supabase → new project, **region London**. Two strings, both from **Connect**:
   the direct one (`db.<ref>.supabase.co:5432`, **IPv6 only** — for `psql` and
   migrations) and the **shared pooler, transaction mode**
   (`aws-1-eu-west-2.pooler.supabase.com:6543`, IPv4 — for Vercel).
2. SQL Editor → paste `db/roles.sql` (pure SQL, no `psql` needed). Then the
   connector password — this one file must go through `psql` on a machine with
   IPv6, because it takes a variable:
   `psql "$DIRECT" -v ON_ERROR_STOP=1 -v connector_password="$(openssl rand -hex 24)" -f db/roles-set-password.sql`
3. Apply `db/schema.sql` then migrations **002 → 007**, in that order. All pure
   SQL — the SQL Editor can run them.
4. Run the five proof queries in §1.4. Query 1 **must** return 0.
5. Cloudflare → create the R2 bucket. It stays private.
6. GitHub → get the code up (see §6).
7. Vercel → import the repo, set `DATABASE_URL` to the **pooler** string with the
   `loler_connector.<ref>` username and `DB_POOL_MAX=1`, deploy.
8. DNS → the four records in §4.
9. Run `scripts/verify-deploy.sh` against the live URL.

Steps 1–4 are the ones that go wrong. Everything else is clicking.

---

## 0. Before you touch anything

### 0.1 `www` and the apex

Decide the public URL now. It gets printed on every label, and reprinting 20,000
of them because the path changed is the expensive way to learn this.

    https://portal.larkinloler.com/app        the application
    https://portal.larkinloler.com/a/<token>  what the QR code on the label opens
    https://larkinloler.com                   marketing, untouched

### 0.2 Check the existing MX records

Do this **before** you change nameservers at the registrar. Moving DNS to
Cloudflare without copying the MX records first silently stops your email, and
you will not notice until someone says they never got a reply.

    dig +short MX larkinloler.com
    dig +short TXT larkinloler.com

Copy every MX, TXT (SPF, DKIM, DMARC, verification) record into Cloudflare
before the nameserver switch.

---

## 1. Supabase — trial on Free, then upgrade

Free is genuinely usable for a trial. Three constraints to know:

| | Supabase Free | Supabase Pro |
|---|---|---|
| Pauses after | **7 days of inactivity** | never |
| Backups | none | daily, point-in-time |
| Cost | £0 | ~£20/mo |

"Pauses after a week of inactivity" is measured by activity, so a portal that
only gets used when an examination is due **will** pause between jobs. A paused
project does not answer — the portal is down, and someone has to open the
dashboard and resume it. That is the reason to upgrade before the pilot, not
after. Free is right for a few days of building and testing; it is not right for
a two-week live-condition trial.

### 1.1 Create the project

Region: **London** (`eu-west-2`). Not the default.

The new-project screen has several options that matter. Field by field:

**Project name.** Rename it from the default (`<your email>'s Project`) to
something you will recognise in six months, e.g. `larkin-loler-portal`. It
cannot be changed from the dashboard afterwards without a support request, and
it appears in connection strings and the Supabase URL.

**Database password.** Generate it, then **copy it before you leave the
screen** — Supabase never shows it again. Two notes on that form:

- The password is for the `postgres` superuser. It is **not** the password the
  application uses. The app connects as `loler_connector`, which you create in
  §1.3 with a separate generated password. Do not confuse the two.
- If the password contains `@ / : ? #` or similar, it must be percent-encoded
  in a connection URL — that is what the warning under the field is telling you.
  This is not theoretical: tested against the driver this app uses
  (`pg-connection-string`), a password containing `+` or `/` placed raw in a
  URL throws `Invalid URL` before it ever reaches Postgres, while the
  percent-encoded form parses correctly. Base64 output contains both characters.

  So generate with `openssl rand -hex 24` — 48 characters, all URL-safe, no
  encoding needed anywhere. Use hex for both passwords on this screen and for
  the connector password in §1.3.

**Region — Europe.** Open the dropdown and confirm it resolves to **London
(`eu-west-2`)**, not Frankfurt or Ireland. This is a UK statutory record and
Ch.11 names London specifically. Region cannot be changed later: moving means
creating a new project and migrating.

**Data access — leave these alone.** All three do something other than what
this project needs:

| Option | What it does | Set it |
|---|---|---|
| Enable Data API | Auto-generates a REST API from your schema, with its own auto-generated grants and RLS defaults | Untick |
| Grant API access to new tables automatically | Exposes every new table in `public` through that API | Leave unticked |
| Enable RLS on new tables automatically | Turns on RLS but attaches no policy | Leave unticked |

Two reasons to turn all of it off:

1. **The values above are Supabase's, not ours.** We apply the exact roles and
   policies from `db/schema.sql` and the migrations. A second, invisible set of
   auto-generated grants applied at table-creation time makes it impossible to
   reason about what the public role can reach — and "can the public role reach
   this table" is the one question that must have a definite answer here.
2. **The Data API is a public HTTP surface with a publishable key.** This
   application never uses it: it talks to Postgres directly over `pg` as
   `loler_connector`. Leaving an unused API pointing at the same tables adds
   attack surface for nothing. Ch.13's whole approach is *one* controlled path
   per role.

Your RLS does not depend on that checkbox. It comes from `ALTER TABLE ... ENABLE
ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` in `db/schema.sql`, per
table, plus the policies — none of which the dashboard manages.

If the Data API stays ticked by mistake, the application still works; it just
means you should not use the generated API and should check later that
`loler_public` still holds no table privileges (§1.4, query 3).

**GitHub (optional) — skip it.** Connecting Supabase to the repo would let
Supabase apply schema changes on push. Do not: our migrations are applied
deliberately by hand (Ch.20: versioned, forward-only, reviewed), and a
push-to-deploy on the database would mean an accidental commit alters a live
statutory record store.

**Advanced configuration** — no need to expand it.

**Then:** wait for provisioning, then open **Connect** at the top of the project
page and choose the right string for where the code runs.

### Which connection string, and why the answer changed

The direct host `db.<ref>.supabase.co` is **IPv6-only** on Free and Pro — that is
documented, and measured against this project:

    $ dig +short db.<ref>.supabase.co A       → (nothing)
    $ dig +short db.<ref>.supabase.co AAAA    → 2a05:d01c:1b7:9300:...
    $ dig +short aws-1-eu-west-2.pooler.supabase.com A → 13.41.42.138, ...

Vercel serverless functions cannot reach an IPv6-only endpoint. So the direct
string I recommended earlier does **not** work for a Vercel deployment, even
though it works from `psql` on a machine with IPv6 (and from a VPS, EC2 or any
long-running container that has IPv6).

What to use, by context:

| Where the code runs | Use | Port |
|---|---|---|
| Vercel (production) | **shared pooler, transaction mode** | 6543 |
| `psql` from a machine with IPv6 | direct connection | 5432 |
| `psql` on an IPv4-only network | shared pooler, **session** mode | 5432 |
| Migrations, `pg_dump`, restore | direct connection | 5432 |

The pooler host is **not** derivable from the region — a region can have several
pooler clusters, and this is not a theoretical caveat: for `eu-west-2` both of
these resolve to different load balancers,

    aws-0-eu-west-2.pooler.supabase.com -> pool-tcp-eu-west-2-...elb.eu-west-2.amazonaws.com
    aws-1-eu-west-2.pooler.supabase.com -> pool-tcp-euw21-...elb.eu-west-2.amazonaws.com

and `aws-2` / `aws-3` do not exist. So the index is a property of your project,
not of your region. **Copy the host from the Connect dialog** — do not compose
it.

> **Measured on the live project (16 Dec): only `aws-1` works and `aws-0` does
> not.** `aws-0` is the index every Supabase doc example shows, and the one an
> earlier draft of this file named, and it answers:
>
>     FATAL: (ENOTFOUND) tenant/user loler_connector.<ref> not found
>
> which reads like a wrong role or a wrong password. It is neither — it is the
> wrong pooler cluster. `aws-1-eu-west-2.pooler.supabase.com` accepts the same
> username and password and connects. If you get `tenant/user ... not found`
> with a username that is definitely `[ROLE].<ref>`, try the other index
> before touching credentials:
>
>     for h in aws-0 aws-1; do psql "postgresql://loler_connector.<ref>:<pw>@$h-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require" -c 'SELECT 1'; done
>
> A wrong host is also exactly how the deployment first failed: the app 500'd
> on every page that touched the database, because the connection string named
> the cluster that does not serve this project.

A custom role works through the pooler. Supabase's docs: "If you connect as a
custom role through the shared pooler, the username is `[ROLE].[PROJECT-REF]`."
So the Vercel `DATABASE_URL` is:

    postgresql://loler_connector.<project-ref>:<connector-password>@aws-1-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require

Three things about that string, each of which causes a specific error if wrong:

- **the username carries the project ref** — `loler_connector.<ref>`, not plain
  `loler_connector`. Plain gives "Tenant or user not found".
- **the database is `/postgres`** — omit it and some drivers send the role name
  as the database, which the pooler rejects with 28P01.
- **`?sslmode=require`** — the pooler is on the public internet.

Transaction mode is fine for this application: every query already runs inside
`BEGIN ... COMMIT` with `SET LOCAL ROLE` and `set_config(..., true)`, and there
are no named prepared statements. Both of those are what transaction mode
requires; a session-level `SET` or a `WITH HOLD` cursor would not survive.

For Vercel also set `DB_POOL_MAX=1`. Each serverless instance keeps its own
pool, and Supabase's guidance is explicit: "Set the pool to 1 connection. The
client is shared by every invocation on that warm instance, so this caps the
instance, not the request." Locally the default is 10.

### 1.2 The thing that will silently break everything

The connection string Supabase gives you is for the `postgres` role.
**`postgres` bypasses row-level security — it is not a true superuser, but
Supabase grants it proxy `BYPASSRLS` via the `supautils` extension, and that is
all it takes.**

If you deploy with that string, every tenant-isolation policy in `db/schema.sql`
becomes decoration. It will not error. It will not log. The application will
work perfectly and serve customer A's assets to customer B on request. The
entire defence in the spec — "one forgotten clause in one new endpoint is a
cross-tenant data leak" — is what the RLS policies exist to catch, and a role
that bypasses RLS makes them unenforceable.

So: run `db/roles.sql` on the new instance and connect as `loler_connector`.

#### `postgres` is not a superuser, and that changes the SQL you can run

Confirmed on a real hosted project: on **every** plan (Free, Pro, Team,
Enterprise) `postgres` is an *admin role*, not a true superuser. Upgrading does
not change this — only self-hosting does. What it does and does not have:

| capability | on Supabase |
|---|---|
| `BYPASSRLS`, bypass RLS, manage roles/schemas/permissions | **yes** |
| create extensions, publications, event triggers (via `supautils`) | yes |
| `ALTER ROLE ... NOSUPERUSER` / `NOBYPASSRLS` | **no** — superuser-only |
| `COPY ... FROM PROGRAM`, altering `auth`/`storage` internals | **no** |

Two consequences for the files in `db/`, both already fixed and verified:

1. **`ALTER ROLE ... NOSUPERUSER` fails** with
   `permission denied to alter role` — even on a role you just created
   yourself. So those attributes are set inside the `CREATE ROLE` statements,
   which a non-superuser *can* do, and never altered afterwards. Migration 004
   asserts the attributes really took, so a role that somehow carries
   `BYPASSRLS` is caught rather than assumed.

2. **`GRANT <new role> TO loler_connector` fails** with
   `permission denied to grant role`, because Postgres 16+ no longer gives a
   `CREATEROLE` role ADMIN OPTION on the roles it creates. Both `roles.sql` and
   migration 004 now issue `SET createrole_self_grant = 'set,inherit'`
   **before** the `CREATE ROLE` statements. Two details that matter and that
   were measured, not assumed:
   - it must be a **session-level** `SET`, not `SET LOCAL` — there is no
     enclosing transaction here (psql and the SQL Editor run each statement in
     its own implicit transaction), so `SET LOCAL` evaporates immediately and
     the later `GRANT` still fails;
   - it must come **before** `CREATE ROLE` — it applies at creation time, not
     at grant time.

   On a self-hosted cluster where the executing role *is* a superuser, the
   `SET` is accepted and has no effect, so this is safe either way.

3. **A third trap, which fails silently.** `public_asset_status()` is
   `SECURITY DEFINER`, so it runs as its owner (whoever ran the migration). Every
   table is RLS-**FORCE**d, and `FORCE` applies to the table owner too — so the
   function can only read a row if its owner is superuser **or** holds
   `BYPASSRLS`. `postgres` does, so this works on Supabase. But if it ever did
   not, the symptom would be invisible: every token returns zero rows and the
   public QR page says "not found" for real assets. Migration 004 therefore
   `RAISE EXCEPTION`s if the function's owner can't see through RLS. If you hit
   that error the fix it prints is:

       ALTER FUNCTION public_asset_status(text)  OWNER TO postgres;
       ALTER FUNCTION public_request_record(text) OWNER TO postgres;

### 1.3 Apply the schema and the roles, in this order

Two ways to do this. **Option A needs no software installed** — you already have
the Supabase dashboard open. Option B is for a machine with `psql`.

#### Option A — the SQL Editor (no install, works from any network)

The SQL Editor runs as `postgres`, which is exactly the role these files now
expect, so every one of them can be pasted in.

1. In the dashboard, left sidebar → **SQL Editor** → **New query**.
2. For each file **in this order**, copy its whole contents into a fresh query
   and press **Run**:

       db/roles.sql
       db/schema.sql
       db/migrations/002-approval-and-visibility.sql
       db/migrations/003-auth-lookup-policy.sql
       db/migrations/004-public-status-path.sql
       db/migrations/005-sequence-grants.sql
       db/migrations/006-view-invoker-and-unprotected-tables.sql
       db/migrations/007-supabase-pooler-compatibility.sql

   One file per query. Order matters — 002 alters tables that `schema.sql`
   creates, 006 fixes things 004 added, 007 revokes Supabase's default grants.

3. **The connector password is the one step the SQL Editor cannot do**, because
   it needs a value you choose. Run this in a new query, replacing the two
   placeholders — generate the password with
   `openssl rand -hex 24` (or any 48-hex-character string) and write it down:

       ALTER ROLE loler_connector PASSWORD '<paste-your-generated-hex-here>';

   Run it any time after `roles.sql`. If you lose the password, just run it
   again with a new one — that is the whole recovery procedure.

**Use hex, not base64.** A base64 password contains `+`, `/` and `=`, and those
are not safe unescaped in a `postgresql://` URL. Measured: raw `ab+cd/ef=gh`
makes the driver throw `Invalid URL`, and even percent-encoded it is a tax you
will pay again every time you paste the string somewhere new.

#### Option B — psql

The password here is the **`postgres`** password, from
**Project Settings → Database → Connection string**, not the connector's.

    export PGPASSWORD='<postgres password>'
    export PGHOST=aws-1-eu-west-2.pooler.supabase.com   # NOT db.<ref>.supabase.co
    export PGUSER=postgres.<project-ref>
    export PGPORT=5432

    psql -d postgres -v ON_ERROR_STOP=1 -f db/roles.sql

    # set the connector password — generate it, use it, and write it down.
    # It is not recoverable from anywhere; if you lose it, run this again.
    psql -d postgres -v ON_ERROR_STOP=1 \
         -v connector_password="$(openssl rand -hex 24)" \
         -f db/roles-set-password.sql

    psql -d postgres -v ON_ERROR_STOP=1 -f db/schema.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/002-approval-and-visibility.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/003-auth-lookup-policy.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/004-public-status-path.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/005-sequence-grants.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/006-view-invoker-and-unprotected-tables.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/007-supabase-pooler-compatibility.sql

Why the **pooler** host and the dot-qualified `postgres.<project-ref>` user
here, when 1.1's connection table says the direct host is fine for a laptop?
Because the direct host `db.<ref>.supabase.co` resolves to an **AAAA record
only** on Free and Pro — there is no `A` record — so it is unreachable from any
IPv4-only network, which includes most office and corporate connections. The
pooler is IPv4 and needs the tenant in the username. Both paths hit the same
database; the pooler is simply the one that works everywhere.

`db/roles-set-password.sql` is the one file that must go through `psql` — it
needs the `-v connector_password=...` variable. Run it without the variable and
it fails with a syntax error and exit code 3 rather than quietly changing
nothing. Every other file is pure SQL, on purpose, so it survives a web editor
(psql meta-commands like `\if` are not SQL and the SQL Editor rejects them).

Migration 005 is the one that grants sequence privileges. Without it, the first
insert that uses a serial sequence fails with
`permission denied for sequence` — that is a real 42501 that this project hit.

### 1.4 Prove the isolation before you go any further

Run `db/verify-all.sql` first — one statement, twelve rows, every row must say
`PASS` and the last must read `ALL 11 CHECKS PASSED`. It checks the
*configuration*: the four roles and their attributes, 18/18 tables RLS-enabled
and forced, 2/2 views `security_invoker`, 0/18 tables reachable by
`loler_public`, 19 policies, 5 triggers.

Then `db/prove-isolation-editor.sql` — the *behaviour*. It counts rows as the
role the application uses with no tenant context, and every count must be 0.

That second file exists because of a subtlety worth stating plainly: the SQL
Editor always connects as `postgres`, which is a superuser, and a superuser
ignores every RLS policy. A bare `SELECT count(*) FROM assets` typed there
returns every tenant's rows and proves nothing — it would report a wide-open
database when the database is in fact correct. So the file does what the
application does:

    BEGIN;
    SET LOCAL ROLE loler_connector;   -- the only login, inherits nothing
    SET LOCAL ROLE loler_app;         -- the role that touches tables
    -- ... counts ...
    COMMIT;

`SET LOCAL` inside a transaction, not a plain `SET ROLE`: the change reverts at
COMMIT and does not linger on the editor's pooled connection, where the next
query would mysteriously return zero rows. Row 1 of the output reports
`current_user`, so a run where the role switch did not stick says so instead of
returning plausible-looking zeros. Verified both ways: without those two lines
the same file reports FAIL on row 1 and nonzero counts everywhere else.

The five queries below are the same proof by hand, for when you have a terminal.

Do not skip this. Five queries, all as `loler_connector`. Define the connection
first — the pooler string is the one that works from any network:

    export L='postgresql://loler_connector.<project-ref>:<connector-password>@aws-1-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require'

    -- 1. a bare connection with no tenant context must see NOTHING
    psql "$L" \
      -c "SET ROLE loler_app; SELECT count(*) FROM assets;"
    -- expect 0

    -- 2. loler_auth must find users (pre-auth lookup) and nothing else
    psql "$L" -c "SET ROLE loler_auth; SELECT count(*) FROM users;"
    -- expect your user count
    psql "$L" -c "SET ROLE loler_auth; SELECT count(*) FROM assets;"
    -- expect: permission denied

    -- 3. the public role holds no table privileges at all
    psql "$L" -c "SET ROLE loler_public; SELECT count(*) FROM assets;"
    -- expect: permission denied

    -- 4. THE VIEWS. A view runs as its OWNER unless security_invoker is set, so
    --    a view owned by postgres bypasses RLS completely. This is not
    --    hypothetical — it was a real leak in this schema (4 assets, 2
    --    inspections, including every public_token, readable with no tenant).
    psql "$L" -c "SET ROLE loler_app; SELECT count(*) FROM asset_public_visibility;"
    -- expect 0
    psql "$L" -c "SET ROLE loler_app; SELECT count(*) FROM inspection_certificate_state;"
    -- expect 0

    -- 5. and no table may be left without RLS forced
    psql "$L" -c "SELECT count(*) FROM pg_class c JOIN pg_namespace s
                     ON s.oid=c.relnamespace WHERE s.nspname='public'
                     AND c.relkind='r'
                     AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);"
    -- expect 0

If query 1 returns a number greater than zero, **stop**. You are connected as a
role that bypasses RLS and the whole design is off.

Queries 4 and 5 are what migration 006 guarantees. Run
`scripts/verify-deploy.sh` with `L` set and it does all five automatically.

### 1.5 Seed

`db/seed.sql` has `PLACEHOLDER` password hashes that are replaced at run time
with a bcrypt hash of a known password. For a live trial you do **not** want the
demo accounts — you want your own administrator and the `larkin` tenant empty
(the hand-off was explicit: `larkin` empty, `larkin-testing` populated).

---

## 2. Cloudflare R2 — object storage

Ch.14 rule 1: bytes never in the database. Ch.14 rule 2: the bucket is private,
always. A public bucket is how client documents end up in search indexes.

    STORAGE_DRIVER=s3
    S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
    S3_BUCKET=larkin-loler
    S3_ACCESS_KEY_ID=<from R2 API token>
    S3_SECRET_ACCESS_KEY=<from R2 API token>
    S3_REGION=auto

Free tier is 10 GB with no egress charge, which will hold a lot of 300 KB
downscaled photos.

**If you leave `STORAGE_DRIVER=local`, every photo and every certificate is lost
on the next deploy.** A container filesystem is ephemeral. That is not a
degradation, it is data loss.

---

## 3. Vercel

Set these in the project's environment panel — never in a file in the repo.
**Only three are read by code today**, verified by grep across `src/`:

    # the POOLER string, not the direct one — see §1.1 for why
    DATABASE_URL=postgresql://loler_connector.<project-ref>:<connector-password>@aws-1-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require
    # serverless: one connection per instance (Supabase's own guidance)
    DB_POOL_MAX=1
    # local | s3. Keep local until the R2 bucket exists — with local, photos
    # land in /tmp and do not survive a cold start.
    STORAGE_DRIVER=local

Once object storage is provisioned, switch to `s3` and add the four:

    STORAGE_DRIVER=s3
    S3_ENDPOINT=...
    S3_BUCKET=...
    S3_ACCESS_KEY_ID=...
    S3_SECRET_ACCESS_KEY=...
    S3_REGION=auto

`APP_SECRET`, `APP_ORIGIN`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`
and `SENTRY_DSN` appear in `.env.example` but are **not referenced anywhere in
`src/`** — sessions are opaque database-backed tokens, so there is no signing
secret to set. Adding them does nothing; leave them out until a feature reads
them.

### `sslmode=require` and the certificate chain

`pg` 8.13 / `pg-connection-string` 2.14 treat `sslmode=require` as
`verify-full`. Supabase presents a self-signed chain on the pooler, so an
unadorned `?sslmode=require` fails with
`self-signed certificate in certificate chain`. `src/lib/db.ts` calls
`libpqCompat()`, which appends `uselibpqcompat=true` when it sees
`sslmode=require`, restoring libpq's semantics. So:

- **the app** — put plain `?sslmode=require` in `DATABASE_URL`; the code adapts
- **`psql`** — also plain `?sslmode=require`; `psql` links libpq and rejects
  `uselibpqcompat` as `invalid URI query parameter`, which breaks section 7 of
  `verify-deploy.sh` with eleven false failures

### If the deploy still 500s

    curl -s https://<your-deployment>/api/health

answers `{"ok":true,"db":"reachable"}` or `{"ok":false,"reason":"..."}` with
one of `not_configured | dns | auth | tls | refused | permission | other`. It
reports the failure class and nothing else — no host, user, password or
version — so it is safe to leave on in production.

`dns` on a live deployment is almost always the wrong pooler cluster: `aws-0`
returns `(ENOTFOUND) tenant/user loler_connector.<ref> not found`, which reads
like a bad password but is a wrong host. See §1.1.

---

## 4. DNS

Nameservers at the registrar point at Cloudflare. Then:

| Name | Type | Value |
|---|---|---|
| `larkinloler.com` | A | Vercel |
| `www` | CNAME | Vercel |
| `portal.larkinloler.com` | CNAME | `cname.vercel-dns.com` |
| `send.larkinloler.com` | TXT/MX | the email provider's DKIM + SPF |

SPF: exactly one per name, or it is invalid. Start DMARC at `p=none`, watch the
reports for a fortnight, then tighten to `p=quarantine`.

Verify:

    curl -sI https://portal.larkinloler.com | head -1     # expect: HTTP/2 200
    dig +short portal.larkinloler.com
    dig +short TXT send.larkinloler.com

Then run the full check:

    scripts/verify-deploy.sh https://portal.larkinloler.com
    # add LOLER_TEST_TOKEN=<a real asset token> to also check a live page

It tests the things that fail quietly: that `/app` and `/portal` refuse an
unauthenticated request, that an unknown token renders the dead-label page
rather than an error, that the public page leaks none of
certificate/examiner/signature/sign-in/defect, that `noindex` and `robots.txt`
are in place. 23 checks with `L` exported, exit 0 when clean.

Note that a path-traversal token (`/a/..%2F..%2Fetc%2Fpasswd`) is rejected by
**Vercel's edge** with a plain-text 400 before Next.js runs — `server: Vercel`,
`x-vercel-error: BAD_REQUEST`, no HTML and no stack trace. That is a safe
outcome and the script accepts it; the same request against a local server
reaches the app and renders the dead-label page. What would not be safe is a
200 that renders a record, so the script inspects the body in both cases.

**Section 7 of that script is the one that matters and the one that needs a
password.** Export `L` as the same database URL the app uses and it checks the
database directly:

    # the pooler string works here too, and it is the one that works from an
    # IPv4-only network. Same username form as the app: loler_connector.<ref>
    export L='postgresql://loler_connector.<project-ref>:<connector-password>@aws-1-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require'
    scripts/verify-deploy.sh https://portal.larkinloler.com

That section exists because of two leaks found in this project's own schema two
days before launch — both of which the application looked completely healthy
with. One: two database views were owned by `postgres` and therefore ran with
owner privileges, bypassing row-level security entirely; `loler_app` with no
tenant context could read every asset and every inspection, including the
`public_token` values that resolve the public status page. Two: four tables
(`organisations`, `web_sessions`, `refresh_tokens`, `login_attempts`) had no
row-level security at all, which on Supabase — where `anon` gets a grant by
default on new tables — would have exposed every tenant's organisation row to
anyone with the publishable key. Migration 006 fixes both; section 7 proves the
fix is still in force.

It **cannot** check row-level security from outside — that needs a database
login, so run `db/verify-all.sql` and `db/prove-isolation-editor.sql` from §1.4
in the SQL Editor. Those two are the ones that matter: section 7 of this script
confirms the configuration is still right, but only the §1.4 files prove the
behaviour — that the app role sees zero rows with no tenant context.

---

## 5. After the trial

1. Upgrade Supabase to Pro — before the free project pauses mid-trial.
2. Turn on daily backups and switch on point-in-time recovery.
3. Run a restore rehearsal. A backup you have never restored from is a hope.
4. The other things on the critical path are not code: physical labels and NFC
   tags (days to weeks of lead time) and email authentication (SPF/DKIM/DMARC).
   Per Ch.21 those two, not the application, are what delay launches.

---

## 6. Getting the code to GitHub

Vercel deploys from a GitHub repository, so this has to happen before step 7.

**The database schema is a separate repository.** `loler/` holds `schema.sql`,
the migrations and the role definitions; `loler_app/` holds the application.
Both need to be on GitHub, because the first thing anyone does on a new
environment is read the migration history.

There are two ways to do this, and I can do the second one for you:

**Option A — you push manually.** From a machine with `gh` authenticated:

    cd loler && git remote add origin git@github.com:<you>/loler-db.git
    git push -u origin main
    cd ../loler_app && git remote add origin git@github.com:<you>/loler-portal.git
    git push -u origin main

**Option B — you connect the GitHub tab here.** Open this project's **GitHub**
tab, click **Authorize GitHub App**, then under Repository Management pick or
create a repository. Tell me when that is done and I will push both
repositories with the full commit history.

**One thing to know about the history.** `.env` *is* still in the git history —
it was committed at `640708d` and untracked later, but untracking a file does
not remove the earlier commit. I checked what it contains:

    DATABASE_URL=postgresql://loler_connector:connector_local_dev_only@127.0.0.1:5432/loler
    APP_SECRET=<32 hex chars generated in the sandbox>

Neither value is usable outside this container: the database is bound to
localhost and `pg_hba` is `trust` there, so that password guards nothing, and
the `APP_SECRET` only ever signed sandbox URLs. A scan of the whole history for
real credential patterns (`sk-`, `AKIA`, `ghp_`, `eyJ`, PEM blocks, and so on)
found nothing else.

So there is no action needed to make the repository public — but set a **fresh**
`APP_SECRET` in Vercel regardless (`openssl rand -hex 32`), and never copy that
`.env` into a deployment. If you would rather the history were scrubbed anyway,
say so and I will rewrite it before the first push — rewriting after a push
means force-pushing, which is worth avoiding.
