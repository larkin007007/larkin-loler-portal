-- ===========================================================================
--  STATE CHECK — safe to run at any time, any number of times.
--
--  Card 2 (2-schema.sql) is NOT wrapped in a transaction and does not use
--  IF NOT EXISTS, so if it was interrupted part-way it could be half applied.
--  This query tells you which situation you are in before you decide whether
--  to re-run it.
--
--  Run it in the SQL Editor. Read the two numbers at the top.
-- ===========================================================================

-- If an earlier file left this connection switched to loler_app (a SET LOCAL
-- ROLE inside an unclosed transaction), the system catalog views below are
-- filtered by that role and the counts come out wrong. RESET ROLE costs
-- nothing when the connection is already postgres.
RESET ROLE;

SELECT
    (SELECT count(*)
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND c.relname IN ('organisations','customers','sites','users','asset_models',
                          'assets','inspections','documents','sds_products',
                          'audit_events','label_prints','refresh_tokens',
                          'access_requests')
    ) AS tables_of_13_present,

    (SELECT count(*)
       FROM pg_policies WHERE schemaname = 'public'
    ) AS policies,

    (SELECT count(*)
       FROM pg_trigger WHERE NOT tgisinternal
    ) AS triggers,

    (SELECT count(*)
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname IN ('current_org','current_actor','current_role_name',
                          'current_customer','is_staff','forbid_mutation',
                          'protect_certificates')
    ) AS helper_functions,

    CASE
      WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r'
               AND c.relname IN ('organisations','customers','sites','users','asset_models',
                                 'assets','inspections','documents','sds_products',
                                 'audit_events','label_prints','refresh_tokens',
                                 'access_requests')) = 0
        THEN 'NOTHING APPLIED — card 2 did not run. Paste it and press Run: safe.'
      WHEN (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind = 'r'
               AND c.relname IN ('organisations','customers','sites','users','asset_models',
                                 'assets','inspections','documents','sds_products',
                                 'audit_events','label_prints','refresh_tokens',
                                 'access_requests')) = 13
        THEN 'CARD 2 IS APPLIED — 13 of 13 tables. Do NOT run card 2 again; go to card 3.'
      ELSE 'PARTIAL — card 2 stopped part-way. Send these numbers to the assistant before doing anything.'
    END AS verdict;
