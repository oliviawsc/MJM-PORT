-- =====================================================================
--  EMERGENCY ONLY: undo supabase/migrations/20261212100000_port_lock_down.sql
--
--  Run this only if the lock-down broke the live pages and people cannot
--  work. It puts the data tables back to "open to everyone, signed in or
--  not" — the unsafe state — so fix the cause and run the lock-down again
--  as soon as possible.
--
--  It does NOT re-open port_users: password hashes stay unreadable and the
--  user table stays unwritable from a browser.
-- =====================================================================

begin;

do $$
declare t record;
begin
  for t in
    select tablename from pg_policies
     where schemaname = 'public' and policyname = 'port_signed_in'
  loop
    -- tables signed-in people could only read (company lists) stay closed
    if not has_table_privilege('authenticated', format('public.%I', t.tablename)::regclass, 'insert') then continue; end if;
    execute format('grant select, insert, update, delete on public.%I to anon', t.tablename);
    execute format('drop policy port_signed_in on public.%I', t.tablename);
    execute format('drop policy if exists %I on public.%I', t.tablename || '_all', t.tablename);
    execute format('create policy %I on public.%I for all to anon, authenticated using (true) with check (true)',
                   t.tablename || '_all', t.tablename);
    raise notice 're-opened: %', t.tablename;
  end loop;
end $$;
grant usage, select on all sequences in schema public to anon;

commit;
