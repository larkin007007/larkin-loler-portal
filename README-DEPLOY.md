# Deploying the LOLER portal

Written against spec Ch.11, Ch.20, Ch.21, Ch.22. This is the checklist; the
reasons behind each step are in the spec and are not repeated in full here.

**Trial on Supabase Free is fine. Two things must be true before you do.**

---

## The 10-minute version

1. Supabase → new project, **region London**, note the **direct** connection
   string (port 5432, not the 6543 pooler).
2. SQL Editor → paste `db/roles.sql`. Then, from `psql`:
   `psql "$DIRECT" -v ON_ERROR_STOP=1 -v connector_password="$(openssl rand -base64 24)" -f db/roles-set-password.sql`
3. Apply `db/schema.sql` then migrations **002, 003, 004, 005** — in that order.
4. Run the three proof queries in §1.4. Query 1 **must** return 0.
5. Cloudflare → create the R2 bucket. It stays private.
6. GitHub → get the code up (see §6).
7. Vercel → import the repo, set the env vars from §3, deploy.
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

Wait for provisioning, then open **Project Settings → Database** and copy the
**direct** connection string — the one on **port 5432**, not the transaction
pooler on 6543.

### 1.2 The thing that will silently break everything

The connection string Supabase gives you is for the `postgres` role.
**`postgres` is a superuser, and a superuser bypasses row-level security
entirely.**

If you deploy with that string, every tenant-isolation policy in `db/schema.sql`
becomes decoration. It will not error. It will not log. The application will
work perfectly and serve customer A's assets to customer B on request. The
entire defence in the spec — "one forgotten clause in one new endpoint is a
cross-tenant data leak" — is what the RLS policies exist to catch, and a
superuser makes them unenforceable.

So: run `db/roles.sql` on the new instance and connect as `loler_connector`.

### 1.3 Apply the schema and the roles, in this order

From a machine with `psql`, against the **direct** connection string. The
password is generated, not typed, and never stored in the repo:

    export PGPASSWORD='<the postgres password from the dashboard>'
    export PGHOST=db.<project-ref>.supabase.co
    export PGUSER=postgres
    export PGPORT=5432

    psql -d postgres -v ON_ERROR_STOP=1 -f db/roles.sql

    # set the connector password — generate it, use it, and write it down.
    # It is not recoverable from anywhere; if you lose it, run this again.
    psql -d postgres -v ON_ERROR_STOP=1 \
         -v connector_password="$(openssl rand -base64 24)" \
         -f db/roles-set-password.sql

    psql -d postgres -v ON_ERROR_STOP=1 -f db/schema.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/002-approval-and-visibility.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/003-auth-lookup-policy.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/004-public-status-path.sql
    psql -d postgres -v ON_ERROR_STOP=1 -f db/migrations/005-sequence-grants.sql

`roles.sql` is pure SQL, so it can also be pasted into Supabase's SQL Editor.
`db/roles-set-password.sql` is the one file that must go through `psql` — it
needs the `-v connector_password=...` variable. Run it without the variable and
it fails with a syntax error and exit code 3 rather than quietly changing
nothing.

Migration 005 is the one that grants sequence privileges. Without it, the first
insert that uses a serial sequence fails with
`permission denied for sequence` — that is a real 42501 that this project hit.

### 1.4 Prove the isolation before you go any further

Do not skip this. Three queries, all as `loler_connector`:

    -- 1. a bare connection with no tenant context must see NOTHING
    psql "postgresql://loler_connector:<pw>@db.<ref>.supabase.co:5432/postgres" \
      -c "SET ROLE loler_app; SELECT count(*) FROM assets;"
    -- expect 0

    -- 2. loler_auth must find users (pre-auth lookup) and nothing else
    psql "..." -c "SET ROLE loler_auth; SELECT count(*) FROM users;"
    -- expect your user count
    psql "..." -c "SET ROLE loler_auth; SELECT count(*) FROM assets;"
    -- expect: permission denied

    -- 3. the public role holds no table privileges at all
    psql "..." -c "SET ROLE loler_public; SELECT count(*) FROM assets;"
    -- expect: permission denied

If query 1 returns a number greater than zero, **stop**. You are connected as a
role that bypasses RLS and the whole design is off.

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

Set every variable from `.env.example` in the project's environment panel —
never in a file in the repo. `APP_SECRET` is `openssl rand -hex 32`.

    DATABASE_URL=postgresql://loler_connector:<generated>@db.<ref>.supabase.co:5432/postgres
    APP_SECRET=<openssl rand -hex 32>
    APP_ORIGIN=https://portal.larkinloler.com
    STORAGE_DRIVER=s3
    S3_ENDPOINT=...
    S3_BUCKET=...
    S3_ACCESS_KEY_ID=...
    S3_SECRET_ACCESS_KEY=...
    S3_REGION=auto
    RESEND_API_KEY=...
    EMAIL_FROM="Larkin Engineering <noreply@send.larkinloler.com>"
    EMAIL_REPLY_TO=office@larkinloler.com
    SENTRY_DSN=...

Note the `sslmode=require` suffix if the driver asks for it. `pg-connection-string`
parses `sslmode` correctly, so `?sslmode=require` on the URL is enough.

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
are in place. Nine checks, exit 0 when clean.

It **cannot** check row-level security from outside — that needs a database
login, so run the three SQL proofs in §1.4 by hand. They are the ones that
matter.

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
