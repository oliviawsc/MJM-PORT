-- =====================================================================
--  PORT: remember which Estate Info a round / a harvesting year uses
--
--  * Budgeted Program: each manuring / maintenance round keeps the Estate
--    Info (latest or history) its blocks were ticked from.
--  * FFB Production: each year of the Summary Harvesting Report keeps the
--    Estate Info its area comes from (also used by Yield by Block).
--
--  Run once in the Supabase SQL editor of the PORT project
--  (pxzvayptwpvuvlenmdwp). Paste the WHOLE file, press Run. Deletes nothing.
--  Safe to run more than once. The result at the end must say DONE.
-- =====================================================================

begin;

do $$ begin
  if to_regclass('public.port_manuring_rounds') is null then
    raise exception 'WRONG PROJECT: the PORT tables are not in this database. Open the Supabase project pxzvayptwpvuvlenmdwp and run it there.';
  end if;
end $$;

alter table public.port_manuring_rounds   add column if not exists "estateProjectId" bigint;
alter table public.port_fieldmaint_rounds add column if not exists "estateProjectId" bigint;

create table if not exists public.port_ffb_year_area (
  estate      text    not null,
  year        integer not null,
  company_id  uuid,
  project_id  bigint,                      -- port_estate_projects.id; empty = the latest estate info
  updated_at  timestamptz not null default now(),
  primary key (estate, year)
);
alter table public.port_ffb_year_area enable row level security;
grant select, insert, update, delete on public.port_ffb_year_area to authenticated;

-- Same rule as the other data tables: after the lock-down, active PORT users
-- only; before it, open like the rest.
do $$ begin
  drop policy if exists port_signed_in on public.port_ffb_year_area;
  drop policy if exists port_ffb_year_area_all on public.port_ffb_year_area;
  if to_regprocedure('public.port_is_user()') is not null then
    create policy port_signed_in on public.port_ffb_year_area for all to authenticated
      using (public.port_is_user()) with check (public.port_is_user());
  else
    grant select, insert, update, delete on public.port_ffb_year_area to anon;
    create policy port_ffb_year_area_all on public.port_ffb_year_area for all to anon, authenticated
      using (true) with check (true);
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

select 'DONE - Estate Info choices can now be saved' as result;
