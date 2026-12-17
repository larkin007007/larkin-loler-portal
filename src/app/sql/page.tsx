'use client';

import { useState } from 'react';

/**
 * Temporary download page for the deployment SQL.
 *
 * The twenty files live in the `loler` repo, not in this one, and they are meant
 * to be pasted into Supabase's SQL Editor one at a time. This page exists so
 * they can be reached without a git clone: numbered names, in run order, with
 * a one-click copy for each.
 *
 * Not linked from anywhere. Remove this route once the deployment is done
 * (or leave it — it contains no data, only schema DDL).
 */

type SqlFile = {
  n: number;
  file: string;
  original: string;
  lines: number;
  title: string;
  what: string;
  fails: string;
};

const FILES: SqlFile[] = [
  {
    n: 1,
    file: '1-roles.sql',
    original: 'db/roles.sql',
    lines: 211,
    title: 'Roles',
    what:
      'Creates the four database roles: loler_connector (the only login), loler_app (RLS-subject), loler_auth (pre-auth only) and loler_public. Also grants membership and sets NOLOGIN/NOINHERIT.',
    fails:
      'If the roles already exist and were made by a different role, this stops with a message naming the GRANT that fixes it. Re-running as the same role is silent and safe.',
  },
  {
    n: 2,
    file: '2-schema.sql',
    original: 'db/schema.sql',
    lines: 378,
    title: 'Schema',
    what:
      'The 13 tables, the helper functions (current_org, is_staff, current_customer), the append-only triggers, and row-level security ENABLEd and FORCEd on every table.',
    fails:
      'Supabase will pop up “Potential issue detected — This query creates tables without enabling Row Level Security”. IT IS A FALSE POSITIVE: this file turns RLS on for ten tables in a DO $$ … LOOP, and the linter only reads literal ALTER TABLE … ENABLE statements, so it cannot see them. Press Cancel, then paste and Run this card anyway. Do NOT press “Run and enable RLS” — it is not needed, and letting a linter apply DDL to a deny-by-default security schema is not something to do blind. Full detail at the bottom of this page.',
  },
  {
    n: 3,
    file: '3-002-approval-and-visibility.sql',
    original: 'db/migrations/002-approval-and-visibility.sql',
    lines: 149,
    title: '002 — Approval and visibility',
    what:
      'inspection_reviews, the inspection_certificate_state view, guard_public_visibility(), asset_public_visibility view, web_sessions.',
    fails:
      'Needs step 2 done first — it alters the assets and inspections tables.',
  },
  {
    n: 4,
    file: '4-003-auth-lookup-policy.sql',
    original: 'db/migrations/003-auth-lookup-policy.sql',
    lines: 66,
    title: '003 — Login lookup policy',
    what:
      'One policy on users, scoped TO loler_auth, so "find the user by email before we know who they are" works without opening the tenant tables.',
    fails: 'Needs step 2 done first (the users table).',
  },
  {
    n: 5,
    file: '5-004-public-status-path.sql',
    original: 'db/migrations/004-public-status-path.sql',
    lines: 384,
    title: '004 — Public QR status path',
    what:
      'The loler_public role, public_asset_status() and public_request_record() (SECURITY DEFINER, returning seven columns and nothing else), upload_sessions, sync_events. Ends with assertions.',
    fails:
      'Can stop with "public_asset_status() is owned by X, which is neither superuser nor has BYPASSRLS". That means the function would silently return zero rows for every token. The error prints the ALTER FUNCTION ... OWNER TO postgres fix. Supabase should not hit this — postgres has BYPASSRLS there.',
  },
  {
    n: 6,
    file: '6-005-sequence-grants.sql',
    original: 'db/migrations/005-sequence-grants.sql',
    lines: 39,
    title: '005 — Sequence grants',
    what:
      'USAGE, SELECT on every sequence plus ALTER DEFAULT PRIVILEGES, so future sequences are covered too.',
    fails:
      'Skip this and the first insert that uses a serial sequence fails with "permission denied for sequence" — a real 42501 this project hit.',
  },
  {
    n: 7,
    file: '7-006-view-invoker-and-unprotected-tables.sql',
    original: 'db/migrations/006-view-invoker-and-unprotected-tables.sql',
    lines: 204,
    title: '006 — Close the view leak',
    what:
      'Sets security_invoker = true on both views (a view runs as its owner unless told otherwise, so a view owned by postgres bypasses RLS completely), force-RLSs organisations, web_sessions, refresh_tokens, and creates the missing login_attempts table.',
    fails:
      'This is the migration that closes a real cross-tenant leak — 4 assets including every public_token were readable with no tenant context before it. If it raises "table(s) in public still have RLS off or unforced", step 5 did not fully apply.',
  },
  {
    n: 8,
    file: '8-007-supabase-pooler-compatibility.sql',
    original: 'db/migrations/007-supabase-pooler-compatibility.sql',
    lines: 126,
    title: '007 — Supabase pooler compatibility',
    what:
      'Grants CONNECT to loler_connector, and revokes Supabase\'s default broad grants from anon and authenticated on every table, view, sequence and function in public. Without it, anon can EXECUTE public_asset_status() — which reads through RLS by design.',
    fails: 'Must run last.',
  },
  {
    n: 9,
    file: '9-008-grant-auth-users-lookup.sql',
    original: 'db/migrations/008-grant-auth-users-lookup.sql',
    lines: 90,
    title: '008 — Grant the login lookup',
    what:
      'GRANT SELECT ON users TO loler_auth, which migration 003 never contained. Without it every sign-in throws "permission denied for table users". Also saved separately as fix-auth-users-grant.sql.',
    fails: 'Nothing — it is idempotent and asserts the grant took.',
  },
  {
    n: 10,
    file: '10-009-admin-only-writes.sql',
    original: 'db/migrations/009-admin-only-writes.sql',
    lines: 299,
    title: '009 — Administrator-only writes',
    what:
      'Splits the FOR ALL policies into separate SELECT and write policies so an examiner can read an asset but not edit it, and adds the users guard trigger that stops a role being changed by anyone who is not an administrator.',
    fails:
      'If it stops on "FOR ALL policy still present on users", an older policy needs dropping — the error names it.',
  },
  {
    n: 11,
    file: '11-010-certificate-signatory.sql',
    original: 'db/migrations/010-certificate-signatory.sql',
    lines: 163,
    title: '010 — Certificate signatory',
    what:
      'Adds users.can_sign_certificates with a staff-only CHECK, so a named examiner can be designated to sign certificates and no other role can claim it.',
    fails: 'Needs step 10 done first (the users policies).',
  },
  {
    n: 12,
    file: '12-011-wipe-organisation.sql',
    original: 'db/migrations/011-wipe-organisation.sql',
    lines: 330,
    title: '011 — Wipe an organisation',
    what:
      'assert_platform_admin(), wipe_preview(), wipe_organisation() and wipe_organisations(). A platform administrator only, a typed organisation name to confirm, its own audit events, and the append-only triggers set aside for the length of one transaction. Audit events are deliberately kept.',
    fails:
      'If it stops on "... is owned by X, which neither is superuser nor bypasses RLS", the function would delete nothing and report success — the error prints the ALTER FUNCTION ... OWNER TO postgres fix.',
  },
  {
    n: 13,
    file: '13-012-organisation-branding.sql',
    original: 'db/migrations/012-organisation-branding.sql',
    lines: 520,
    title: '012 — Organisation branding',
    what:
      'organisations.brand_json with a guard trigger so only an administrator can change the logo, colours or the public-visibility default, plus a shape check on what may be stored.',
    fails: 'Needs step 12 done first (the wipe functions are not required, but the order is fixed).',
  },
  {
    n: 14,
    file: '14-013-examiner-theme-and-brand.sql',
    original: 'db/migrations/013-examiner-theme-and-brand.sql',
    lines: 176,
    title: '013 — Examiner theme',
    what:
      'users.theme (paper / workshop / hivis) and users.density as per-user preferences, defaulted, so a display choice is never mistaken for an organisation setting.',
    fails: 'Needs step 13 done first.',
  },
  {
    n: 15,
    file: '15-014-untested-assets.sql',
    original: 'db/migrations/014-untested-assets.sql',
    lines: 169,
    title: '014 — Untested assets',
    what:
      'Adds the never_tested status, makes it the default for a new asset, and a CHECK that refuses an asset claiming in_test with no examination behind it.',
    fails: 'Needs step 2 done first (the assets table and its status constraint).',
  },
  {
    n: 16,
    file: '16-015-photo-thumbnails.sql',
    original: 'db/migrations/015-photo-thumbnails.sql',
    lines: 211,
    title: '015 — Photo thumbnails',
    what:
      'documents.thumbnail_key and thumbnail_bytes, and public_asset_photo() — the one function the anonymous public page uses to get an asset photograph. It reads owner_asset_id only, so an inspection defect photograph cannot appear on the public page by construction, and it honours the customer visibility toggle.',
    fails:
      'If it stops on "public_asset_photo() is owned by X", the function would return nothing — the error prints the ALTER FUNCTION ... OWNER TO postgres fix.',
  },
  {
    n: 17,
    file: '17-016-due-notifications.sql',
    original: 'db/migrations/016-due-notifications.sql',
    lines: 389,
    title: '016 — Due notifications',
    what:
      'The notification ladder: one row per reminder (30 days before, then 7, 14 and 21 days overdue) plus due_notifications to record what was raised and when. Platform-wide defaults live with a null organisation_id and every tenant inherits them, so the ladder is defined in one place and a tenant can still add its own rungs. Also due_rung_status() — the function the Due & overdue board reads.',
    fails:
      'If it stops on "expected 4 platform ladder rungs, found 8", the file was interrupted part-way through. Re-run it; it is written to be safe to run more than once.',
  },
  {
    n: 18,
    file: '18-017-remove-user-and-act-as.sql',
    original: 'db/migrations/017-remove-user-and-act-as.sql',
    lines: 287,
    title: '017 — Remove a user, act as a user',
    what:
      'Adds the removed status, removed_at and removed_by, user_history_refs() (how many examinations, approvals, documents, labels and audit entries a user is attached to), an administrator DELETE policy and guard_user_delete(), which refuses to delete a platform administrator or yourself. Also web_sessions.acting_as_user_id, the column behind "act as another user".',
    fails:
      'Needs step 2 done first (the users and web_sessions tables). Run it before using the Remove or Act as buttons on the Users screen — the app reads these columns.',
  },
  {
    n: 19,
    file: '19-018-exam-work-queue.sql',
    original: 'db/migrations/018-exam-work-queue.sql',
    lines: 296,
    title: '018 — Examination work queue',
    what:
      'The table behind the bulk "add to queue" action on the asset register. A list of equipment the office has decided needs examining — not to be confused with the examiner\'s offline upload queue, which lives on the device. Staff-only, one entry per asset, and a trigger refusing a queue row whose customer disagrees with the asset\'s.',
    fails:
      'Needs step 2 done first (organisations, customers, assets, users). Run it before using Add to queue on the register — the app reads this table.',
  },
  {
    n: 20,
    file: '20-019-examiners-create-customers.sql',
    original: 'db/migrations/019-examiners-create-customers.sql',
    lines: 88,
    title: '019 — Examiners may create customers',
    what:
      'Widens the customers INSERT policy so an examiner can add a customer, and during a spreadsheet import as well. Update and delete stay administrator-only: creating a customer is like creating an asset, but changing or removing one alters a record other people\'s assets and certificates already point at.',
    fails:
      'Run it before an examiner tries to add a customer, by hand or through the import. Without it they get "Your role cannot add customers".',
  },
];

const PASSWORD_STEP = `ALTER ROLE loler_connector PASSWORD '<paste-your-generated-hex-here>';`;

export default function SqlPage() {
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(file: string) {
    try {
      const res = await fetch(`/sql/${file}`);
      const text = await res.text();
      await navigator.clipboard.writeText(text);
      setCopied(file);
      setTimeout(() => setCopied((c) => (c === file ? null : c)), 2500);
    } catch {
      // clipboard blocked — the download link next to it still works
      setCopied(null);
    }
  }

  return (
    <main
      style={{
        maxWidth: 900,
        margin: '0 auto',
        padding: '48px 20px 80px',
        fontSize: 15,
        lineHeight: 1.6,
      }}
    >
      <h1 style={{ fontSize: 28, marginBottom: 8 }}>Deployment SQL</h1>

      <section
        style={{
          border: '2px solid #c81e1e',
          background: 'rgba(200,30,30,0.07)',
          borderRadius: 10,
          padding: 18,
          margin: '16px 0 24px',
        }}
      >
        <strong style={{ fontSize: 17 }}>
          🔴 FIX — one GRANT was missing from the migration files
        </strong>
        <p style={{ margin: '10px 0' }}>
          Found on the live deployment, not locally. Migration{' '}
          <code>003</code> created the <code>users_auth_lookup</code> policy but{' '}
          <strong>
            never granted <code>SELECT</code> on <code>users</code> to{' '}
            <code>loler_auth</code>
          </strong>
          . A policy says which <em>rows</em> a role may see; a GRANT says
          whether it may touch the table at all. Both are needed, and only one
          was written.
        </p>
        <p style={{ margin: '10px 0' }}>
          The symptom is that{' '}
          <strong>every sign-in fails with a 500</strong>, not with
          &ldquo;email or password is incorrect&rdquo;:
        </p>
        <pre
          style={{
            background: 'rgba(128,128,128,0.15)',
            padding: 12,
            borderRadius: 8,
            overflowX: 'auto',
            fontSize: 12,
          }}
        >
          {'ERROR:  permission denied for table users   (SQLSTATE 42501)'}
        </pre>
        <p style={{ margin: '10px 0' }}>
          Run{' '}
          <a href="/sql/fix-auth-users-grant.sql" download>
            <strong>fix-auth-users-grant.sql</strong>
          </a>{' '}
          in the SQL Editor. It is <code>GRANT SELECT ON users TO loler_auth;</code>{' '}
          plus an assertion, and it is idempotent — safe to run more than once.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          Why it survived verification: the development database had that grant
          applied <strong>by hand</strong> and it was never written into a
          migration, so the local instance worked while a database built from
          the committed files could not log anyone in.{' '}
          <code>verify-all.sql</code> now has check 12 for exactly this —
          it asserts both the grant and the policy — and it was tested against
          the broken state to confirm it reports FAIL rather than passing
          quietly.
        </p>
      </section>

      <section
        style={{
          border: '2px solid #0a7d4f',
          background: 'rgba(10,125,79,0.07)',
          borderRadius: 10,
          padding: 18,
          margin: '16px 0 24px',
        }}
      >
        <strong style={{ fontSize: 17 }}>
          ✅ DATABASE DEPLOYMENT VERIFIED — configuration AND behaviour
        </strong>
        <p style={{ margin: '10px 0' }}>
          <code>verify-all.sql</code> returned{' '}
          <strong>ALL 18 CHECKS PASSED, 0 failures</strong>, with{' '}
          <code>can_login: loler_connector</code>. Then{' '}
          <code>prove-isolation-editor.sql</code> returned{' '}
          <strong>ALL 6 CHECKS PASSED</strong> with{' '}
          <code>current_user = loler_app</code> and every count <strong>0</strong>{' '}
          — zero rows visible to the app role with no tenant context, which is
          the security property itself. Here is what the two runs prove, with
          the numbers:
        </p>
        <ul style={{ margin: '10px 0 10px 18px', padding: 0, lineHeight: 1.7 }}>
          <li>
            <strong>18 of 18 tables</strong> have row-level security enabled{' '}
            <em>and</em> forced — so not even the table owner escapes a policy.
          </li>
          <li>
            <strong>2 of 2 views</strong> set <code>security_invoker</code> —
            the real leak found in this schema, where a view owned by{' '}
            <code>postgres</code> handed out every <code>public_token</code> with
            no tenant context.
          </li>
          <li>
            <strong>0 of 18 tables</strong> are readable by{' '}
            <code>loler_public</code> — the role the QR page uses can reach the
            two status functions and nothing else.
          </li>
          <li>
            <code>loler_connector</code> is the <strong>only</strong> role that
            can log in, it is <code>NOINHERIT</code>, and none of the four
            carries <code>rolsuper</code> or <code>BYPASSRLS</code>.
          </li>
          <li>
            <strong>19 policies</strong> across 17 tables and{' '}
            <strong>5 append-only / guard triggers</strong> are in place.
          </li>
          <li>
            <strong>Behaviour:</strong> as <code>loler_app</code> with no tenant
            context, <code>assets</code>, <code>inspections</code>,{' '}
            <code>customers</code>, <code>documents</code>,{' '}
            <code>users</code> and <em>both views</em> all return{' '}
            <strong>0 rows</strong>. Deny-by-default is in force, not just
            configured.
          </li>
        </ul>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          Card 1 (<a href="/sql/1-roles.sql">1-roles.sql</a>) now ends by
          asserting the login attributes, so the defect that left the connector{' '}
          <code>NOLOGIN</code> cannot regress silently again.{' '}
          <a href="/sql/fix-connector-login.sql" download>
            fix-connector-login.sql
          </a>{' '}
          is kept for reference. <strong>Nothing left to redo in the
          database.</strong>
        </p>
      </section>

      <p style={{ opacity: 0.75, marginTop: 0 }}>
        Twenty files. Paste them into the Supabase SQL Editor{' '}
        <strong>one at a time, in this order</strong>. Each file is a separate
        query. Order matters: 002 alters tables that 2-schema creates, 007
        revokes Supabase&apos;s default grants and must run after it, and every
        migration builds on the one before.
      </p>

      <details style={{ margin: '20px 0', fontSize: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
          Where am I? Check what has actually been applied before carrying on
        </summary>
        <p style={{ opacity: 0.8 }}>
          If a run was interrupted — Supabase maintenance, a dropped
          connection, a red error — do not guess. Card 2 is neither idempotent
          nor wrapped in a transaction, so a half-finished run is possible and
          re-running it would fail with <code>already exists</code>. Run this
          read-only query first:
        </p>
        <p style={{ opacity: 0.8 }}>
          <a href="/sql/0-state-check.sql" download>
            <code>0-state-check.sql</code>
          </a>{' '}
          — or copy it directly:
        </p>
        <pre
          style={{
            background: 'rgba(128,128,128,0.15)',
            padding: 12,
            borderRadius: 8,
            overflowX: 'auto',
            fontSize: 12,
          }}
        >{`SELECT count(*) AS tables_of_13_present
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r'
   AND c.relname IN ('organisations','customers','sites','users','asset_models',
                     'assets','inspections','documents','sds_products',
                     'audit_events','label_prints','refresh_tokens',
                     'access_requests');`}</pre>
        <p style={{ opacity: 0.8 }}>
          <strong>0</strong> → nothing applied, paste card 2 and press Run.{' '}
          <strong>13</strong> → card 2 is done, move to card 3.{' '}
          <strong>anything else</strong> → it stopped half-way; send me the
          number.
        </p>
      </details>

      <section
        style={{
          border: '2px solid #0a7d4f',
          background: 'rgba(10,125,79,0.07)',
          borderRadius: 10,
          padding: 18,
          margin: '24px 0',
        }}
      >
        <strong style={{ fontSize: 17 }}>
          ✅ All 19 cards done — now prove it worked
        </strong>
        <p style={{ margin: '10px 0' }}>
          Running the cards successfully means the SQL executed. It does not
          prove the isolation is in force. Two files do that — both run in the
          SQL Editor, no terminal needed. <strong>verify-all.sql</strong> first:
        </p>
        <p style={{ margin: '10px 0', fontSize: 16 }}>
          <a href="/sql/verify-all.sql" download>
            <strong>verify-all.sql</strong>
          </a>{' '}
          ← <strong>run this one</strong>
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          It is <strong>one single statement</strong>, so it cannot be
          half-run: press Run and you get one table of 19 rows. Every row must
          say <code>PASS</code>, and the last row must read{' '}
          <code>ALL 18 CHECKS PASSED</code>. The <code>detail</code> column shows
          the actual numbers — <code>18 of 18 tables</code>,{' '}
          <code>2 of 2 views</code>, <code>0 of 18 tables readable by
          loler_public</code> — so you can see it measured something rather
          than just printing PASS.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          <a href="/sql/verify.sql" download>
            <code>verify.sql</code>
          </a>{' '}
          is the same checks written as six separate statements returning detail
          per object — useful if you want to see every role and every table
          named. But if your editor only runs the statement under the cursor
          you would see just one of the six, so <strong>prefer
          verify-all.sql</strong>.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          It checks: the four roles have the right attributes (only the
          connector may log in; none may be superuser or bypass RLS) · the
          connector is a member of all three working roles · all 18 tables are
          RLS-enabled <em>and</em> forced · both views set{' '}
          <code>security_invoker</code> · the two <code>SECURITY DEFINER</code>{' '}
          functions are owned by a role that can see through FORCE RLS ·{' '}
          <code>loler_public</code> holds no table privilege.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          <strong>If any row says FAIL</strong>, stop and send it to me — do not
          proceed to the app.
        </p>
        <hr style={{ border: 0, borderTop: '1px solid rgba(128,128,128,0.3)', margin: '16px 0' }} />
        <p style={{ margin: '10px 0' }}>
          <a href="/sql/prove-isolation-editor.sql" download>
            <strong>prove-isolation-editor.sql</strong>
          </a>{' '}
          ← <strong>then run this one, also in the SQL Editor</strong>
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          <code>verify-all.sql</code> checks the <em>configuration</em>. This
          file checks the <em>behaviour</em>: it counts rows as the role the
          application uses, with no tenant context set, and every count must be{' '}
          <strong>0</strong>. Zero rows is the security property; any row is a
          cross-tenant leak.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          The SQL Editor always connects as <code>postgres</code>, which is a
          superuser, and a superuser ignores every RLS policy — so a plain{' '}
          <code>SELECT count(*)</code> there returns every tenant&apos;s rows
          and proves nothing. This file therefore does what the application
          does: <code>SET LOCAL ROLE loler_connector</code> then{' '}
          <code>SET LOCAL ROLE loler_app</code>, inside a transaction so the
          role change reverts at <code>COMMIT</code> and does not linger on the
          editor&apos;s pooled connection. Row 1 reports which role did the
          counting, so a run where the switch did not stick is visible rather
          than silently wrong.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          Expect one table of 12 rows, all <code>PASS</code>, ending{' '}
          <code>ALL 6 CHECKS PASSED</code>. <strong>Press Run on the whole
          file</strong> — if you highlight one line, the role switch never
          happens and row 1 will say <code>current_user = postgres</code>.
        </p>
        <p
          style={{
            margin: '10px 0',
            fontSize: 14,
            padding: 12,
            borderRadius: 8,
            border: '1px solid rgba(200,30,30,0.45)',
            background: 'rgba(200,30,30,0.06)',
          }}
        >
          <strong>
            ⚠ Do not run the <code>BEGIN; SET LOCAL ROLE …</code> lines on their
            own.
          </strong>{' '}
          They are the mechanism inside this file, not a step. Run alone they
          open a transaction and leave it open with the connection switched to{' '}
          <code>loler_app</code> — the role that sees nothing. Your next query
          in that tab then returns zero rows with no error at all, and{' '}
          <code>verify-all.sql</code> reports <code>0 of 15 tables</code>{' '}
          instead of <code>0 of 18</code> because{' '}
          <code>has_table_privilege()</code> skips objects the current role
          cannot see.
          <br />
          <br />
          Every file on this page now opens with <code>RESET ROLE;</code> so a
          connection left in that state heals itself — but the clean fix is to
          press <strong>+</strong> for a fresh query tab and run{' '}
          <a href="/sql/prove-isolation-editor.sql">the whole file</a>.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.85 }}>
          <a href="/sql/prove-isolation.sql" download>
            <code>prove-isolation.sql</code>
          </a>{' '}
          is the same proof written for <code>psql</code> instead, for when you
          have a terminal and want it in CI: it runs as{' '}
          <code>loler_connector</code> over the pooler and raises an exception
          (psql exit code 3) if anything is wrong.
        </p>
      </section>

      <details style={{ margin: '20px 0', fontSize: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
          Which button do I press in the SQL Editor?
        </summary>
        <p style={{ opacity: 0.8 }}>
          You do not need to press <em>Save</em>. The orange dot on the query
          tab only means &ldquo;unsaved edits&rdquo; — it has no effect on the
          database. To move on, press the <strong>+</strong> beside the tab for
          a new blank query, paste the next card, and press the green{' '}
          <strong>Run</strong>.
        </p>
        <a href="/sql/annotated.png" target="_blank" rel="noreferrer">
          <img
            src="/sql/annotated.png"
            alt="The Supabase SQL Editor with the query tab, the + button, the Run button and the results line marked 1 to 4."
            style={{
              width: '100%',
              borderRadius: 8,
              border: '1px solid rgba(128,128,128,0.35)',
              marginTop: 8,
            }}
          />
        </a>
      </details>

      <p
        style={{
          background: 'var(--surface-inverse, #1a1a1a)',
          color: 'var(--text-inverse, #fff)',
          padding: '12px 16px',
          borderRadius: 8,
          fontSize: 14,
        }}
      >
        Set the connector password once, after step 1. Generate it with{' '}
        <code style={{ fontFamily: 'monospace' }}>openssl rand -hex 24</code> —
        use hex, not base64 (base64 has <code>+</code>, <code>/</code> and{' '}
        <code>=</code>, which break <code>postgresql://</code> URLs).
      </p>

      <div
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'center',
          margin: '24px 0',
          flexWrap: 'wrap',
        }}
      >
        <a
          href="/sql/loler-sql.zip"
          download
          style={{
            background: 'var(--accent, #0a5)',
            color: '#fff',
            padding: '10px 18px',
            borderRadius: 8,
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          Download all 19 as a zip
        </a>
        <span style={{ opacity: 0.7, fontSize: 14 }}>
          or copy each one below
        </span>
      </div>

      {FILES.map((f) => (
        <section
          key={f.file}
          style={{
            border: '1px solid rgba(128,128,128,0.3)',
            borderRadius: 10,
            padding: 18,
            marginBottom: 14,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <span
              style={{
                display: 'inline-grid',
                placeItems: 'center',
                width: 28,
                height: 28,
                borderRadius: 14,
                background: 'var(--accent, #0a5)',
                color: '#fff',
                fontWeight: 700,
                fontSize: 14,
                flexShrink: 0,
              }}
            >
              {f.n}
            </span>
            <strong style={{ fontSize: 17 }}>{f.title}</strong>
            <span style={{ opacity: 0.6, fontSize: 13 }}>
              {f.lines} lines
            </span>
            <code style={{ opacity: 0.6, fontSize: 12 }}>{f.original}</code>
          </div>

          <p style={{ margin: '10px 0 6px' }}>{f.what}</p>
          <p style={{ margin: '0 0 14px', fontSize: 14, opacity: 0.8 }}>
            <strong>Watch for:</strong> {f.fails}
          </p>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => copy(f.file)}
              style={{
                cursor: 'pointer',
                padding: '8px 16px',
                borderRadius: 8,
                border: '1px solid rgba(128,128,128,0.4)',
                background: copied === f.file ? '#0a5' : 'transparent',
                color: copied === f.file ? '#fff' : 'inherit',
                fontWeight: 600,
                fontSize: 14,
              }}
            >
              {copied === f.file ? 'Copied' : 'Copy to clipboard'}
            </button>
            <a
              href={`/sql/${f.file}`}
              download
              style={{
                padding: '8px 16px',
                borderRadius: 8,
                border: '1px solid rgba(128,128,128,0.4)',
                textDecoration: 'none',
                fontSize: 14,
              }}
            >
              Download {f.file}
            </a>
          </div>
        </section>
      ))}

      <section
        style={{
          border: '2px solid #c87800',
          background: 'rgba(200,120,0,0.08)',
          borderRadius: 10,
          padding: 18,
          marginTop: 28,
        }}
      >
        <strong style={{ fontSize: 17 }}>
          ⚠ Card 2 will show “Potential issue detected” — it is wrong
        </strong>
        <p style={{ margin: '10px 0' }}>
          The SQL Editor lints what it <em>reads</em>. Card 2 turns row-level
          security on for ten tables inside a <code>DO $$ … LOOP</code>:
        </p>
        <pre
          style={{
            background: 'rgba(128,128,128,0.15)',
            padding: 12,
            borderRadius: 8,
            overflowX: 'auto',
            fontSize: 13,
          }}
        >{`FOREACH t IN ARRAY ARRAY['customers','sites','assets','inspections',
                         'documents','asset_models','sds_products',
                         'label_prints'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
END LOOP;`}</pre>
        <p style={{ margin: '10px 0' }}>
          The linter only pattern-matches literal{' '}
          <code>ALTER TABLE … ENABLE ROW LEVEL SECURITY</code> statements. It
          cannot execute a loop, so it cannot see these and reports the tables
          as unprotected. <strong>They are not.</strong>
        </p>
        <p style={{ margin: '10px 0' }}>
          For the record — after the whole chain has been applied, every table
          in <code>public</code> is both enabled <em>and</em> forced (18 of 18
          here, including the tables added by the migrations), and migration
          006 <code>RAISE EXCEPTION</code>s if any is not. The four checks at
          the bottom of this page prove it on your own database.
        </p>
        <p style={{ margin: '10px 0' }}>
          <strong>So: press Cancel, then paste card 2 again and press Run.</strong>{' '}
          Do <strong>not</strong> press “Run and enable RLS”. It is unnecessary,
          and you should not let a linter apply DDL to a deny-by-default
          security schema sight-unseen — the file already handles it, and a
          stray generated policy is one more thing that has to be audited.
        </p>
        <p style={{ margin: '10px 0', fontSize: 14, opacity: 0.8 }}>
          If you already pressed Cancel: nothing was executed.{' '}
          <strong>Card 2 has not run yet</strong> — paste it in again and press
          Run.
        </p>
      </section>

      <section
        style={{
          border: '1px solid rgba(128,128,128,0.3)',
          borderRadius: 10,
          padding: 18,
          marginTop: 28,
        }}
      >
        <strong style={{ fontSize: 17 }}>After step 1 — set the password</strong>
        <p style={{ margin: '10px 0' }}>
          The SQL Editor cannot generate a secret for you, so this one line is
          the only thing you run by hand. Replace the placeholder with your
          generated hex and run it as a new query:
        </p>
        <pre
          style={{
            background: 'rgba(128,128,128,0.15)',
            padding: 12,
            borderRadius: 8,
            overflowX: 'auto',
            fontSize: 13,
          }}
        >
          {PASSWORD_STEP}
        </pre>
        <p style={{ opacity: 0.75, fontSize: 14 }}>
          Write it down — it is not recoverable. If you lose it, run the same
          line again with a new one.
        </p>
      </section>

      <section
        style={{
          border: '1px solid rgba(128,128,128,0.3)',
          borderRadius: 10,
          padding: 18,
          marginTop: 14,
        }}
      >
        <strong style={{ fontSize: 17 }}>
          Then prove it — 4 checks, don&apos;t skip
        </strong>
        <pre
          style={{
            background: 'rgba(128,128,128,0.15)',
            padding: 12,
            borderRadius: 8,
            overflowX: 'auto',
            fontSize: 13,
            marginTop: 10,
          }}
        >{`SET ROLE loler_app;
SELECT count(*) FROM assets;
-- MUST be 0. If it is not, you are bypassing RLS — stop.

SET ROLE loler_app;
SELECT count(*) FROM asset_public_visibility;
-- MUST be 0. This one WAS a real leak.

SET ROLE loler_public;
SELECT count(*) FROM assets;
-- MUST say: permission denied

SELECT count(*) FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
 WHERE s.nspname = 'public' AND c.relkind = 'r'
   AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
-- MUST be 0`}</pre>
      </section>
    </main>
  );
}
