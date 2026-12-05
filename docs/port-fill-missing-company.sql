-- =====================================================================
--  PORT: give a company to records saved without one
--
--  Records saved with only a location name (Mantap workers, Budget, ...)
--  before the location was linked to its company have no company. This
--  fills it in from the location → company links (port_estate_company).
--
--  FIRST: sign in from MJM Intranet and open Plantation Operation once, so
--  every current location is linked to its company.
--  Then run in the Supabase SQL editor of the PORT project. Paste the WHOLE
--  file and press Run. Changes only empty company fields; deletes nothing.
--  Safe to run more than once. The result lists, per table, how many records
--  got a company and how many still have none.
-- =====================================================================

begin;

create temp table if not exists _fill_result (tbl text, filled int, still_empty int);
truncate _fill_result;

do $$
declare t record; n int; left_over int;
begin
  if to_regclass('public.port_estate_company') is null then
    raise exception 'WRONG PROJECT: port_estate_company is not in this database. Open the Supabase project pxzvayptwpvuvlenmdwp and run it there.';
  end if;
  -- every table that has both an estate (location) and a company column
  for t in
    select c.table_name from information_schema.columns c
     where c.table_schema = 'public' and c.column_name = 'company_id'
       and c.table_name not in ('port_estate_company', 'port_companies', 'port_user_companies', 'port_user_company_access')
       and exists (select 1 from information_schema.columns e
                    where e.table_schema = 'public' and e.table_name = c.table_name and e.column_name = 'estate')
       and exists (select 1 from information_schema.tables x
                    where x.table_schema = 'public' and x.table_name = c.table_name and x.table_type = 'BASE TABLE')
     order by 1
  loop
    execute format('update public.%I d set company_id = l.company_id from public.port_estate_company l
                     where d.company_id is null and l.estate = d.estate and l.company_id is not null', t.table_name);
    get diagnostics n = row_count;
    execute format('select count(*) from public.%I where company_id is null', t.table_name) into left_over;
    if n > 0 or left_over > 0 then insert into _fill_result values (t.table_name, n, left_over); end if;
  end loop;
end $$;

commit;

select coalesce(tbl, 'DONE - every record already has a company') as "table",
       filled as "got a company now", still_empty as "still no company"
  from _fill_result
 right join (select 1) one on true
 order by 1;

-- "still no company" above 0: those records use a location name that is not
-- linked to any company (an old name, or a name two companies share).
-- See which names:
--   select estate, count(*) from public.port_transactions where company_id is null group by 1;
