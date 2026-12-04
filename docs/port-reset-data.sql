-- =====================================================================
--  PORT + Mantap: DELETE ALL RECORDS, keep every user, start the data again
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
--    * the old estate / location names and their company links (the current
--      ones come back from MJM Intranet at the next sign-in)
--
--  Kept, untouched:
--    * every user: people from MJM Intranet, Mantap workers and their logins,
--      User Access, Mantap portal users
--    * the company list and who may open which company
--
--  Paste the WHOLE file and press Run (no text selected). The result table
--  at the end shows what is left: 0 everywhere except the users.
--  If it stops with an error, nothing has been deleted.
-- =====================================================================

begin;

-- ── 1. Every record ─────────────────────────────────────────────────────
do $$
declare
  t text;
  r regclass;
  found regclass[] := '{}';
  wanted text[] := array[
    'port_transactions', 'port_items', 'port_locations', 'port_manuring_rounds',
    'port_fieldmaint_rounds', 'port_maint_claims', 'port_chem_ingredients',
    'port_rainfall_txns', 'port_dashboard_comments', 'port_mgmt_monthly',
    'port_estate_blocks', 'port_estate_projects', 'port_estate_meta',
    'port_estate_records', 'port_estate_tables',
    'port_ffb_production', 'port_ffb_block_yield', 'port_ffb_penalty', 'port_ffb_year_area',
    'port_carlos_cases', 'ffb_weighbridge_variance',
    'stone_weighbridge_entries', 'stone_weighbridge_po',
    -- old estate / location names and their links
    'port_estate_company', 'port_estates'
  ];
  -- never emptied, whatever points where
  keep text[] := array['port_users', 'port_worker_details', 'port_companies',
                       'port_user_companies', 'port_user_company_access', 'mantap_portal_users'];
begin
  if to_regclass('public.port_users') is null or to_regclass('public.port_transactions') is null then
    raise exception 'WRONG PROJECT: the PORT tables are not in this database. Open the Supabase project pxzvayptwpvuvlenmdwp and run it there.';
  end if;
  foreach t in array wanted loop
    if to_regclass('public.' || t) is not null then found := found || to_regclass('public.' || t); end if;
  end loop;
  -- a table that is not on the list but points at one that is (a foreign key)
  -- has to be emptied in the same statement, or the database refuses
  loop
    r := null;
    select c.conrelid::regclass into r from pg_constraint c
     where c.contype = 'f' and c.confrelid = any(found::oid[]) and not (c.conrelid = any(found::oid[]))
     limit 1;
    exit when r is null;
    if (select n.nspname <> 'public' or k.relname = any(keep)
          from pg_class k join pg_namespace n on n.oid = k.relnamespace where k.oid = r) then
      raise exception 'STOPPED, nothing deleted: table % points at a table being emptied and must not be emptied itself.', r;
    end if;
    raise notice 'also emptied (points at an emptied table): %', r;
    found := found || r;
  end loop;
  execute 'truncate table ' || (select string_agg(x::text, ', ') from unnest(found) x) || ' restart identity';
  raise notice 'emptied % tables', array_length(found, 1);
end $$;

commit;

-- ── Result (the SQL editor shows this table: every number must be 0,
--    except the last line = users, all kept) ────────────────────────
select 'port_transactions' as what, count(*) as rows_left from public.port_transactions
union all select 'port_items', count(*) from public.port_items
union all select 'port_locations', count(*) from public.port_locations
union all select 'port_rainfall_txns', count(*) from public.port_rainfall_txns
union all select 'port_estate_company', count(*) from public.port_estate_company
union all select 'port_estates', count(*) from public.port_estates
union all select 'users (kept)', count(*) from public.port_users;
