"""
builds supabase/seed/cow_farmers_every_center.sql: every milk center gets 2 cow farmers who have already joined it
(made in the app, approved by the admin, and accepted by the center), so each area manager can record cow milk straight away.
    python3 supabase/seed/make_cow_farmers.py
everything is made up: names, phones and cnic numbers are random, the pictures are drawn (draw_portraits.py),
public/farmers/f344.jpg onwards.
"""
import json
import random
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import make_farmers as MF  # noqa: E402
import make_center_requests as MCR  # noqa: E402

# identities by region (2 a center: enough for 50 centers)
REGIONS = {'punjab': 34, 'pothohar': 20, 'south': 12, 'sindh': 14, 'kp': 10, 'hazara': 5, 'baloch': 5}
FIRST_SLUG = 344    # after the 165 farmers of farmer_requests_every_center.sql
R = random.Random(20261215)


def main():
    used = json.loads((HERE / 'farmers.json').read_text()) + json.loads((HERE / 'farmers_for_every_center.json').read_text())
    used_names = {f['full_name'] for f in used}
    used_phones = {f['phone'] for f in used}
    used_emails = {f['email'] for f in used if f.get('email')}
    pool = []
    regions = [r for r, n in REGIONS.items() for _ in range(n)]
    for i, region in enumerate(regions):
        female = R.random() < 0.12
        while True:
            name = R.choice(MF.WOMEN_FIRST + MF.WOMEN) if female else f"{R.choice(MF.FIRST)} {R.choice(MF.SURNAMES[region])}"
            if name not in used_names:
                break
            female = False if female and R.random() < 0.5 else female
        used_names.add(name)
        p = MF.phone()
        while p in used_phones:
            p = MF.phone()
        used_phones.add(p)
        base = re.sub(r'[^a-z]', '', name.lower().replace('muhammad', 'm').replace('haji ', '').replace('hafiz ', ''))
        email = f"{base[:18]}{R.randint(100, 9999)}@gmail.com"
        while email in used_emails:
            email = f"{base[:18]}{R.randint(100, 9999)}@gmail.com"
        used_emails.add(email)
        cattle = R.choice([3, 4, 5, 6, 6, 8, 10, 12, 15, 20])
        pool.append({
            'slug': f"f{FIRST_SLUG + i:03d}", 'region': region, 'full_name': name, 'female': female, 'age': R.randint(24, 68), 'phone': p,
            'email': email,
            'cnic_tail': f"{R.randint(1000000, 9999999)}-{R.choice([2, 4, 6, 8]) if female else R.choice([1, 3, 5, 7, 9])}",
            'address': R.choice(['Near Jamia Masjid', 'Main bazaar road', 'Near government school', 'Behind the union council office',
                                 'Street 2, near the canal bridge', 'Near the BHU dispensary', 'Dera next to the tube well']),
            'farm_name': R.choice(MF.FARMS).format(s=name.split()[-1]) if R.random() < 0.45 else None,
            'milk_type': 'cow', 'cattle': cattle, 'litres': round(cattle * 10 * R.uniform(0.55, 0.8)),
            'notes': R.choice(MF.NOTES) if R.random() < 0.7 else None,
            # hours ago: joined the app, approved by the admin, asked the center, accepted by the center
            'joined_h': round(R.uniform(300, 900), 2), 'approved_h': round(R.uniform(200, 290), 2),
            'asked_h': round(R.uniform(120, 190), 2), 'accepted_h': round(R.uniform(30, 110), 2),
            'seed': R.randint(1, 10**9),
        })
    (HERE / 'cow_farmers_for_every_center.json').write_text(json.dumps(pool, indent=1, ensure_ascii=False))
    cities = {c.lower(): {'code': v[2], 'lat': v[0], 'lng': v[1], 'region': MCR.FIRST_REGIONS[c], 'villages': v[3]} for c, v in MF.CITIES.items()}
    cities.update({c.lower(): {'code': v[2], 'lat': v[0], 'lng': v[1], 'region': v[3], 'villages': v[4]} for c, v in MF.MORE.items()})
    write_sql(pool, cities)
    if '--no-pictures' not in sys.argv:
        MCR.draw(pool)


def write_sql(pool, cities):
    q = lambda x: json.dumps(x, ensure_ascii=False).replace("'", "''")
    sql = f"""-- 2 cow farmers for EVERY milk center, already joined: made in the ApnaDairy app, approved by the admin and accepted
-- by the center, so each area manager can record cow milk from them straight away (Milk collection → Record milk).
-- made with supabase/seed/make_cow_farmers.py; names, phones and cnic numbers are made up and the pictures
-- (public/farmers/f344.jpg onwards) are drawn. each farmer is made in the center's own city.
-- run after 45_farmer_app.sql, once the super admin exists. safe to run again: a center that already has 2 farmers from
-- this file gets no more, and new milk centers get theirs when you run it again.
-- change the number of cow farmers each center should get here:
select set_config('seed.cow_per_center', '2', false);
-- remove them later with supabase/seed/remove_farmers_from_app.sql (it removes every farmer from the app).

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'farmer_profiles' and column_name = 'app_managed') then
    raise exception 'run 45_farmer_app.sql first';
  end if;
  if not exists (select 1 from public.profiles where role = 'super_admin' and status = 'active') then
    raise exception 'the super admin must exist first';
  end if;
end $$;

create or replace function pg_temp.cities()
returns jsonb language sql immutable as $c$ select '{q(cities)}'::jsonb $c$;

create or replace function pg_temp.pool()
returns jsonb language sql immutable as $p$ select '{q(pool)}'::jsonb $p$;

create or replace function pg_temp.join_center(f jsonb, c public.area_managers, n integer)
returns void
language plpgsql
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_admin uuid := (select id from public.profiles where role = 'super_admin' and status = 'active' order by created_at limit 1);
  v_city  jsonb := pg_temp.cities() -> lower(trim(c.city));
  v_vill  text[] := coalesce(nullif(array(select jsonb_array_elements_text(v_city->'villages')), '{{}}'),
                             array['Islampura', 'Noorpur', 'Rehmanabad', 'Dhok Syedan', 'Nai Abadi', 'Chak 12', 'Ghousia Colony', 'Shadman Town']);
  v_village text := v_vill[1 + ((n + 3) % cardinality(v_vill))];
  v_code  text := coalesce(v_city->>'code', '3' || lpad((10000 + abs(hashtext(lower(c.city))) % 89999)::text, 4, '0'));
  v_lat   float8 := coalesce(c.latitude, (v_city->>'lat')::float8, 31.5) + (random() - 0.5) * 0.2;
  v_lng   float8 := coalesce(c.longitude, (v_city->>'lng')::float8, 74.3) + (random() - 0.5) * 0.2;
  v_join  timestamptz := now() - ((f->>'joined_h')::numeric * interval '1 hour');
  v_ok    timestamptz := now() - ((f->>'approved_h')::numeric * interval '1 hour');
  v_ask   timestamptz := now() - ((f->>'asked_h')::numeric * interval '1 hour');
  v_yes   timestamptz := now() - ((f->>'accepted_h')::numeric * interval '1 hour');
  v_phone text := f->>'phone';
begin
  -- a phone already used at this center would clash: give this farmer a new one
  while exists (select 1 from public.farmers x where x.area_manager_id = c.id and public.norm_phone(x.phone) = public.norm_phone(v_phone))
     or exists (select 1 from public.profiles x where x.phone = v_phone) loop
    v_phone := '03' || (array['00', '01', '03', '04', '05', '06', '07', '08', '21', '33', '45'])[1 + floor(random() * 11)::int] || lpad(floor(random() * 10000000)::text, 7, '0');
  end loop;
  -- the account and the details sent from the app, approved by the admin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', f->>'email',
          extensions.crypt(gen_random_uuid()::text || clock_timestamp()::text, extensions.gen_salt('bf')), v_join,
          '{{"provider": "email", "providers": ["email"]}}',
          jsonb_build_object('role', 'farmer', 'full_name', f->>'full_name', 'phone', v_phone), v_join, v_ok, '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', f->>'email', 'email_verified', true), 'email', v_yes, v_join, v_ok);
  update public.profiles set created_at = v_join, updated_at = v_ok where id = v_id;
  insert into public.farmer_profiles (user_id, photo_path, city, village, address, latitude, longitude, farm_name, milk_type,
                                      cattle_count, daily_litres, notes, submitted_at, cnic, app_managed, verified_by, verified_at, created_at, updated_at)
  values (v_id, '/farmers/' || (f->>'slug') || '.jpg', c.city, v_village, (f->>'address') || ', ' || v_village, round(v_lat::numeric, 5), round(v_lng::numeric, 5),
          f->>'farm_name', 'cow', (f->>'cattle')::int, (f->>'litres')::numeric, f->>'notes',
          v_join + interval '10 minutes', v_code || '-' || (f->>'cnic_tail'), true, v_admin, v_ok, v_join, v_ok);

  -- the request to this center, already accepted (made before the farmer is active, so the app does not pick another center)
  insert into public.farmer_requests (farmer_id, area_manager_id, note, status, created_at, answered_at)
  values (v_id, c.id, format('Assalam o Alaikum. I have %s cows and can bring about %s litres of cow milk every day.', f->>'cattle', f->>'litres'),
          'accepted', v_ask, v_yes);
  update public.profiles set status = 'active', updated_at = v_ok where id = v_id;

  -- the farmer on the center's list, the same way accepting a request adds them
  perform set_config('apnadairy.farmer_link', 'on', true);
  insert into public.farmers (area_manager_id, profile_id, full_name, phone, village, milk_type, cattle_count, created_at)
  values (c.id, v_id, f->>'full_name', v_phone, v_village, 'cow', (f->>'cattle')::int, v_yes);
  perform set_config('apnadairy.farmer_link', 'off', true);
  insert into public.notifications (user_id, kind, title, body, link, created_at, read_at)
  values (v_id, 'center_accepted', c.center_name || ' accepted you',
          'You can now bring your milk to ' || c.center_name || '. Each can is tested and priced in front of you.', null, v_yes, v_yes);
end;
$$;

do $$
declare
  v_pool  jsonb := pg_temp.pool();
  v_each  integer := greatest(1, least(10, current_setting('seed.cow_per_center')::int));
  c       public.area_managers;
  v_have  integer;
  v_made  integer := 0;
  v_names text[];
  v_region text;
  f       jsonb;
begin
  for c in select a.* from public.area_managers a join public.profiles o on o.id = a.user_id and o.status = 'active'
            where a.type = 'milk_center' and a.verification_status = 'active' order by a.created_at
  loop
    -- farmers from this file this center already has
    v_have := (select count(*) from public.farmers x join auth.users u on u.id = x.profile_id
                where x.area_manager_id = c.id and lower(u.email) in (select lower(p->>'email') from jsonb_array_elements(v_pool) p));
    v_region := coalesce(pg_temp.cities() -> lower(trim(c.city)) ->> 'region', 'punjab');
    v_names := '{{}}';
    while v_have < v_each loop
      -- the next farmer not used yet, from the center's own region if one is left
      select x into f from jsonb_array_elements(v_pool) with ordinality t(x, i)
       where not exists (select 1 from auth.users u where lower(u.email) = lower(x->>'email'))
       order by (x->>'region' = v_region) desc, i limit 1;
      if f is null then
        raise notice 'all % farmers of this file are used; run make_cow_farmers.py with a bigger pool for more centers', jsonb_array_length(v_pool);
        return;
      end if;
      perform pg_temp.join_center(f, c, v_have);
      v_names := v_names || (f->>'full_name');
      v_have := v_have + 1;
      v_made := v_made + 1;
    end loop;
    if cardinality(v_names) > 0 then
      insert into public.notifications (user_id, kind, title, body, link)
      values (c.user_id, 'farmer_joined', array_to_string(v_names, ' and ') || case when cardinality(v_names) > 1 then ' now sell' else ' now sells' end || ' cow milk to you',
              'They are on your Farmers list. Record their milk from Milk collection.', '/manager/farmers');
    end if;
  end loop;
  raise notice '% cow farmers joined milk centers', v_made;
end $$;

-- every milk center and its cow farmers
select a.center_name, a.city, string_agg(x.full_name || ' (' || x.phone || ')', ', ' order by x.created_at) as cow_farmers_from_this_file
  from public.area_managers a
  join public.farmers x on x.area_manager_id = a.id and x.milk_type = 'cow' and x.is_active
  join auth.users u on u.id = x.profile_id
 where a.type = 'milk_center' and a.verification_status = 'active'
   and lower(u.email) in (select lower(p->>'email') from jsonb_array_elements(pg_temp.pool()) p)
 group by a.id, a.center_name, a.city order by a.city, a.center_name;
"""
    (HERE / 'cow_farmers_every_center.sql').write_text(sql)
    print('wrote cow_farmers_every_center.sql with', len(pool), 'farmers to choose from')


if __name__ == '__main__':
    main()
