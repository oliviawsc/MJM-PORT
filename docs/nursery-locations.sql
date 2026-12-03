-- =====================================================================
-- Estate Info: a location can be an estate or a nursery
--   Nursery plots use the same block table; the page only changes the
--   wording and the figures it shows (Plot, Section, Capacity (seedlings),
--   Plot density). Run once in Supabase (SQL Editor). Safe to run again.
-- =====================================================================
create table if not exists public.port_estate_locations (
  estate      text primary key,                 -- location name, as in port_estate_blocks.estate
  company_id  uuid references public.port_companies (id),
  kind        text not null default 'estate' check (kind in ('estate', 'nursery')),
  updated_by  text not null default '',
  updated_at  timestamptz not null default now()
);
alter table public.port_estate_locations enable row level security;
grant select, insert, update, delete on public.port_estate_locations to anon, authenticated;
drop policy if exists port_estate_locations_all on public.port_estate_locations;
create policy port_estate_locations_all on public.port_estate_locations for all to anon, authenticated using (true) with check (true);

-- Default from the name: a location called "... Nursery ..." is a nursery.
-- (Ulu Niah Nursery No.1, Ulu Niah Nursery No.2, Batu Niah Nursery)
insert into public.port_estate_locations (estate, company_id, kind)
select x.estate, x.company_id, 'nursery'
from (
  select estate, (array_agg(company_id))[1] as company_id from public.port_estate_projects group by estate
  union
  select estate, (array_agg(company_id))[1] from public.port_estate_blocks group by estate
) x
where x.estate ilike '%nursery%'
on conflict (estate) do nothing;
