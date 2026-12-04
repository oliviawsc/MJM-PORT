-- =====================================================================
--  PORT + Mantap: DELETE ALL RECORDS AND WORKERS, start the set-up again
--
--  THIS CANNOT BE UNDONE. No backup copy is made by this script.
--  Run in the Supabase SQL editor of the PORT project (pxzvayptwpvuvlenmdwp).
--
--  Deleted:
--    * every record: stock items, stock locations, transactions, manuring and
--      maintenance rounds, claims, chemical ingredients, rainfall, dashboard
--      comments, management report figures, estate blocks / projects / dates /
--      tables / records, FFB production / block yield / penalty, Carlos cases,
--      weighbridge variance, stone weighbridge POs and entries
--    * the old estate / location names and their company links
--    * every Mantap worker account (User ID logins "<id>@psms.app"), their
--      details and their sign-in accounts
--
--  Kept:
--    * people who sign in from MJM Intranet (port_users rows with a real
--      email) — their saved location list is emptied; it fills again at their
--      next Intranet sign-in
--    * the company list, who may open which company, and PORT → User Access
--    * Mantap portal users (web / mobile access list)
--
--  Step 1 (optional, safe): see how much each table holds first — run only
--  the SELECT at the very bottom of this file.
-- =====================================================================

begin;

-- ── 1. Every record ─────────────────────────────────────────────────────
do $$
declare
  t text;
  found text[] := '{}';
  wanted text[] := array[
    'port_transactions', 'port_items', 'port_locations', 'port_manuring_rounds',
    'port_fieldmaint_rounds', 'port_maint_claims', 'port_chem_ingredients',
    'port_rainfall_txns', 'port_dashboard_comments', 'port_mgmt_monthly',
    'port_estate_blocks', 'port_estate_projects', 'port_estate_meta',
    'port_estate_records', 'port_estate_tables',
    'port_ffb_production', 'port_ffb_block_yield', 'port_ffb_penalty',
    'port_carlos_cases', 'ffb_weighbridge_variance',
    'stone_weighbridge_entries', 'stone_weighbridge_po',
    -- old estate / location names and their links
    'port_estate_company', 'port_estates'
  ];
begin
  foreach t in array wanted loop
    if to_regclass('public.' || t) is not null then found := found || format('public.%I', t); end if;
  end loop;
  -- one statement: the tables reference each other. A table NOT on this list
  -- that references one of them makes this fail, and then nothing is deleted.
  execute 'truncate table ' || array_to_string(found, ', ') || ' restart identity';
  raise notice 'emptied % tables', array_length(found, 1);
end $$;

-- ── 2. Mantap worker accounts (User ID logins) ──────────────────────────
do $$
declare n int;
begin
  -- their sign-in accounts
  delete from auth.users where lower(email) like '%@psms.app';
  get diagnostics n = row_count;
  raise notice 'worker sign-in accounts deleted: %', n;
  -- the workers themselves (port_worker_details goes with them)
  delete from public.port_users where lower(email) like '%@psms.app';
  get diagnostics n = row_count;
  raise notice 'workers deleted: %', n;
  if to_regclass('public.mantap_login_attempts') is not null then delete from public.mantap_login_attempts; end if;
  if to_regclass('public.stock_login_attempts')  is not null then delete from public.stock_login_attempts;  end if;
end $$;

-- ── 3. People from the Intranet: forget the old location names ──────────
do $$
begin
  -- the column is jsonb on a fresh set-up, text[] on an older one
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'port_users' and column_name = 'estates') = 'ARRAY' then
    execute 'update public.port_users set estates = ''{}''';
  else
    execute 'update public.port_users set estates = ''[]''';
  end if;
end $$;

commit;

-- ── Count check (run before to see what will go, after to confirm) ──────
-- select 'port_transactions' t, count(*) from public.port_transactions
-- union all select 'port_items', count(*) from public.port_items
-- union all select 'port_locations', count(*) from public.port_locations
-- union all select 'port_rainfall_txns', count(*) from public.port_rainfall_txns
-- union all select 'port_estate_blocks', count(*) from public.port_estate_blocks
-- union all select 'port_estate_projects', count(*) from public.port_estate_projects
-- union all select 'port_ffb_production', count(*) from public.port_ffb_production
-- union all select 'port_carlos_cases', count(*) from public.port_carlos_cases
-- union all select 'port_estate_company', count(*) from public.port_estate_company
-- union all select 'workers (port_users @psms.app)', count(*) from public.port_users where lower(email) like '%@psms.app'
-- union all select 'intranet people (kept)', count(*) from public.port_users where lower(email) not like '%@psms.app';
