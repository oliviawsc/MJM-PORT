-- =====================================================================
--  Mantap: temporary worker logins (User ID + password 12345)
--
--  Run in the Supabase SQL editor of the PORT project (pxzvayptwpvuvlenmdwp).
--  Paste the WHOLE file and press Run. Deletes nothing. Safe to run again:
--  a User ID that already exists is left as it is.
--
--  Each code is matched to ONE location name (MJM Intranet locations, as
--  registered at the last Intranet sign-in). If a code matches no location,
--  or more than one, NOTHING is created and the message says which names
--  were found: then change the pattern in the list below and run again.
--
--  User ID  Name               Location  Modules
--  smp1     Ardhy              SMP       all
--  mp1      Ogix               MP        all
--  mp2      Fatih (Manager)    MP        all
--  esm1     Syamsir            ESM       Baja (Fertilizer)
--  esm2     Adhy               ESM       Racun (Chemical)
--  esm3     Thaju (Manager)    ESM       Anak Sawit (Seedling)
--  esm4     Mechanic           ESM       Peralatan (Tools)
--  une1     Doni               UNE       all
--  une2     Sunarno            UNE       all
--
--  User IDs are not case sensitive: SMP1 and smp1 both work.
-- =====================================================================

begin;

create temp table if not exists _loc_code (code text, pattern text);
truncate _loc_code;
insert into _loc_code values
  ('SMP', 'sungai mak%'),        -- Sungai Mak Plantation
  ('MP',  'meridian%'),          -- Meridian Palma
  ('ESM', '%seri mawar%'),       -- Estet Seri Mawar
  ('UNE', 'ulu niah estate%');   -- Ulu Niah Estate (not the nurseries)

create temp table if not exists _new_worker (user_id text, name text, code text, modules text);
truncate _new_worker;
insert into _new_worker values
  ('smp1', 'Ardhy',           'SMP', 'all'),
  ('mp1',  'Ogix',            'MP',  'all'),
  ('mp2',  'Fatih (Manager)', 'MP',  'all'),
  ('esm1', 'Syamsir',         'ESM', 'estate_baja'),
  ('esm2', 'Adhy',            'ESM', 'estate_racun'),
  ('esm3', 'Thaju (Manager)', 'ESM', 'estate_anak'),
  ('esm4', 'Mechanic',        'ESM', 'tools_mobile_cat'),
  ('une1', 'Doni',            'UNE', 'all'),
  ('une2', 'Sunarno',         'UNE', 'all');

create temp table if not exists _result (user_id text, name text, location text, modules text, result text);
truncate _result;

do $$
declare
  c record; w record; hits text[]; loc text; all_names text;
  is_array boolean; perms jsonb; n int := 0; next_id bigint;
  pw_hash constant text := '5994471abb01112afcc18159f6cc74b4f511b99806da59b3caf5a9c173cacfc5'; -- SHA-256 of 12345
  mods constant text[] := array['estate_baja', 'estate_racun', 'estate_anak', 'mobile_rainfall', 'tools_mobile_cat'];
begin
  if to_regclass('public.port_users') is null or to_regclass('public.port_estate_company') is null then
    raise exception 'WRONG PROJECT: open the Supabase project pxzvayptwpvuvlenmdwp (Plantation Operation) and run it there.';
  end if;

  -- 1. every code must match exactly one location
  select string_agg(estate, ', ' order by estate) into all_names from public.port_estate_company;
  for c in select * from _loc_code loop
    select array_agg(estate order by estate) into hits from public.port_estate_company where lower(estate) like c.pattern;
    if coalesce(array_length(hits, 1), 0) <> 1 then
      raise exception 'STOPPED, nothing created: % matches % location(s) (%). Locations known now: %. Sign in from MJM Intranet and open Plantation Operation once if the list is empty.',
        c.code, coalesce(array_length(hits, 1), 0), coalesce(array_to_string(hits, ', '), 'none'), coalesce(all_names, 'none');
    end if;
    update _new_worker set code = hits[1] where code = c.code;   -- code -> the real location name
  end loop;

  select data_type = 'ARRAY' into is_array from information_schema.columns
   where table_schema = 'public' and table_name = 'port_users' and column_name = 'estates';
  select greatest(coalesce(max(id), 0) + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint) into next_id from public.port_users;

  -- 2. the workers
  for w in select * from _new_worker loop
    loc := w.code;
    if exists (select 1 from public.port_users where lower(email) = w.user_id || '@psms.app') then
      insert into _result values (w.user_id, w.name, loc, w.modules, 'already exists - left as it is');
      continue;
    end if;
    -- module access: 'all' = every module; otherwise only the one named
    perms := jsonb_build_object('__role', 'estate_user');
    if w.modules <> 'all' then
      perms := perms || (select jsonb_object_agg(m, case when m = w.modules then 'edit' else 'none' end) from unnest(mods) m);
    end if;
    if is_array then
      execute 'insert into public.port_users (id, name, email, password_hash, estates, permissions, status) values ($1, $2, $3, $4, array[$5], $6, ''active'')'
        using next_id + n, w.name, w.user_id || '@psms.app', pw_hash, loc, perms;
    else
      execute 'insert into public.port_users (id, name, email, password_hash, estates, permissions, status) values ($1, $2, $3, $4, jsonb_build_array($5), $6, ''active'')'
        using next_id + n, w.name, w.user_id || '@psms.app', pw_hash, loc, perms;
    end if;
    n := n + 1;
    insert into _result values (w.user_id, w.name, loc, w.modules, 'created');
  end loop;
end $$;

commit;

select upper(user_id) as "User ID", name as "Name", location as "Location",
       case modules when 'all' then 'all modules' when 'estate_baja' then 'Baja' when 'estate_racun' then 'Racun'
                    when 'estate_anak' then 'Anak Sawit' when 'tools_mobile_cat' then 'Peralatan' else modules end as "Modules",
       result as "Result"
  from _result order by user_id;
