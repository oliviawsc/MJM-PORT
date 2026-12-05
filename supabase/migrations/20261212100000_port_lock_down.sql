-- =====================================================================
--  PORT: close the database to people who are not signed in
--
--  Before this, the port_* tables (users, stock, rainfall, estate info,
--  FFB, weighbridge, ...) answered anyone on the internet who had the
--  public key printed in the pages — no sign-in needed — including the
--  password hashes in port_users, and anyone could write or delete rows.
--
--  After this:
--    * nobody who is not signed in can read, write or call anything;
--    * a signed-in person must be an ACTIVE PORT user (a row in port_users,
--      which only the Edge Functions create at an MJM Intranet / Worker
--      Portal sign-in) to read or write the data tables;
--    * port_users: a person reads only their own row (the Super Admin reads
--      all), nobody can read password_hash from a browser, and a browser
--      can only update its own last_active. Roles, page access, status and
--      passwords are changed by the Edge Functions only.
--
--  What it does NOT do yet: limit a signed-in user to their own companies /
--  estates inside the database (that is still enforced by the pages).
--
--  BEFORE RUNNING: the pages that send the person's sign-in must be live
--  (port-auth.js + the page changes of the same commit, and the same change
--  in MJMElon/Mantap public/stock). Run in the Supabase SQL editor.
--  To undo in an emergency: docs/port-lock-down-undo.sql
--  Safe to run more than once.
-- =====================================================================

begin;

do $$ begin
  if to_regclass('public.port_users') is null then
    raise exception 'WRONG PROJECT: port_users is not in this database. Open the Supabase project pxzvayptwpvuvlenmdwp and run it there.';
  end if;
end $$;

-- anything that could not be changed is listed here and shown at the end
create temp table if not exists _port_lock_log (item text, problem text);
truncate _port_lock_log;

-- ── Who is calling ──────────────────────────────────────────────────────
create or replace function public.port_caller_email()
returns text language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

-- Signed in AND an active PORT user (or the built-in Super Admin account)
create or replace function public.port_is_user()
returns boolean language sql stable security definer set search_path = public as $$
  select public.port_caller_email() <> ''
     and (public.port_caller_email() = 'hqadmin.puigroups@gmail.com'
       or exists (
            select 1 from public.port_users u
             where lower(u.email) = public.port_caller_email()
               and coalesce(u.status, 'active') <> 'inactive'))
$$;

create or replace function public.port_is_superadmin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.port_caller_email() = 'hqadmin.puigroups@gmail.com'
      or exists (
           select 1 from public.port_users u
            where lower(u.email) = public.port_caller_email()
              and to_jsonb(u.permissions) ->> '__role' = 'superadmin'
              and coalesce(u.status, 'active') <> 'inactive')
$$;

grant execute on function public.port_caller_email(), public.port_is_user(), public.port_is_superadmin() to authenticated;

-- ── 1. Not signed in = nothing ──────────────────────────────────────────
revoke all on all tables    in schema public from anon;
revoke all on all sequences in schema public from anon;
-- tables made later (by the SQL editor) do not open themselves to anon again
alter default privileges in schema public revoke all on tables    from anon;
alter default privileges in schema public revoke all on sequences from anon;

-- Functions (RPC): no longer callable without a sign-in. Whoever is signed in
-- keeps exactly the functions they could call before.
do $$
declare f record; had_auth boolean;
begin
  for f in
    select p.oid, p.oid::regprocedure::text as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind in ('f', 'p')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    begin
      had_auth := has_function_privilege('authenticated', f.oid, 'execute');
      execute format('revoke execute on routine %s from public, anon', f.sig);
      if had_auth then execute format('grant execute on routine %s to authenticated', f.sig); end if;
      execute format('grant execute on routine %s to service_role', f.sig);
    exception when others then
      insert into _port_lock_log values ('function ' || f.sig, sqlerrm);
    end;
  end loop;
end $$;

-- ── 2. port_users: own row only, never the password hash ────────────────
alter table public.port_users enable row level security;
do $$
declare p record; cols text;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'port_users' loop
    execute format('drop policy %I on public.port_users', p.policyname);
  end loop;
  revoke all on public.port_users from anon, authenticated;
  select string_agg(quote_ident(column_name), ', ') into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'port_users' and column_name <> 'password_hash';
  execute format('grant select (%s) on public.port_users to authenticated', cols);
  grant update (last_active) on public.port_users to authenticated;
end $$;

create policy port_users_read on public.port_users for select to authenticated
  using (lower(email) = public.port_caller_email() or public.port_is_superadmin());
create policy port_users_touch on public.port_users for update to authenticated
  using (lower(email) = public.port_caller_email())
  with check (lower(email) = public.port_caller_email());

-- ── 3. Data tables: active PORT users only ──────────────────────────────
-- Every table of the public schema that was wide open — an "allow everyone"
-- rule (using true), or no row security at all — gets ONE rule instead:
-- the caller must be an active PORT user. Tables that already had a real
-- rule, or none (Edge-Function-only tables), are left exactly as they are.
do $$
declare t record; p record; was_open boolean;
begin
  for t in
    select c.oid, c.relname, c.relrowsecurity
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname <> 'port_users'
       and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
     order by c.relname
  loop
    begin
      was_open := false;
      for p in
        select policyname from pg_policies
         where schemaname = 'public' and tablename = t.relname and permissive = 'PERMISSIVE'
           and policyname <> 'port_signed_in'
           and coalesce(qual, 'true') = 'true' and coalesce(with_check, 'true') = 'true'
      loop
        execute format('drop policy %I on public.%I', p.policyname, t.relname);
        was_open := true;
      end loop;
      -- no row security at all, yet readable or writable by signed-in people
      if not t.relrowsecurity and (
           has_table_privilege('authenticated', t.oid, 'select') or has_table_privilege('authenticated', t.oid, 'insert')
        or has_table_privilege('authenticated', t.oid, 'update') or has_table_privilege('authenticated', t.oid, 'delete')) then
        was_open := true;
      end if;
      if was_open then
        execute format('alter table public.%I enable row level security', t.relname);
        execute format('drop policy if exists port_signed_in on public.%I', t.relname);
        execute format('create policy port_signed_in on public.%I for all to authenticated '
                       'using (public.port_is_user()) with check (public.port_is_user())', t.relname);
        raise notice 'locked to signed-in PORT users: %', t.relname;
      end if;
    exception when others then
      insert into _port_lock_log values ('table ' || t.relname, sqlerrm);
    end;
  end loop;
end $$;

commit;

-- ── Result (the SQL editor shows this table) ────────────────────────────
select 'DONE - nothing is open to people who are not signed in' as item, '' as problem
 where not exists (select 1 from _port_lock_log)
   and not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon')
union all
select item, problem from _port_lock_log
union all
select 'still open to anon: ' || table_name, string_agg(privilege_type, ', ')
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee = 'anon' group by table_name;
