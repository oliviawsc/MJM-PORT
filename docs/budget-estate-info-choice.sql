-- =====================================================================
--  Budgeted Program: each round can follow a chosen Estate Info
--
--  Run in Supabase (PORT project) → SQL Editor. Safe to run more than once.
--  Adds one column to the two round tables. Empty (null) = the round follows
--  the latest estate info of its location; a value = that estate info
--  (port_estate_projects.id). If that estate info is deleted the round goes
--  back to following the latest.
--  The page works before this is run: rounds then always follow the latest.
-- =====================================================================

alter table public.port_manuring_rounds
  add column if not exists "estateProjectId" bigint references public.port_estate_projects (id) on delete set null;
alter table public.port_fieldmaint_rounds
  add column if not exists "estateProjectId" bigint references public.port_estate_projects (id) on delete set null;

notify pgrst, 'reload schema';
