"""
builds supabase/seed/farmer_requests_every_center.sql: new farmers from the app (with drawn portraits in
public/farmers/) who ask every milk center to take their milk, so every area manager has farmer requests.
    python3 supabase/seed/make_center_requests.py
everything is made up: names, phones and cnic numbers are random, the pictures are drawn (draw_portraits.py).
the farmers are made in each center's own city when the sql runs, so it works for any center.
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
import draw_portraits as DP  # noqa: E402

# identities to choose from, by region, so a farmer's name fits the center's city (5 a center: enough for 30+ centers)
REGIONS = {'punjab': 50, 'pothohar': 30, 'south': 20, 'sindh': 25, 'kp': 20, 'hazara': 10, 'baloch': 10}
FIRST_SLUG = 179    # after the 178 farmers of farmers_from_app.sql
# region of the first 7 cities of make_farmers.py (the 18 later ones carry their own)
FIRST_REGIONS = {'Lahore': 'punjab', 'Faisalabad': 'punjab', 'Sialkot': 'punjab', 'Islamabad': 'pothohar', 'Rawalpindi': 'pothohar',
                 'Multan': 'south', 'Gujranwala': 'punjab'}
R = random.Random(20261210)


def main():
    old = json.loads((HERE / 'farmers.json').read_text())
    used_names = {f['full_name'] for f in old}
    used_phones = {f['phone'] for f in old}
    pool = []
    regions = [r for r, n in REGIONS.items() for _ in range(n)]
    for i, region in enumerate(regions):
        female = R.random() < 0.14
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
        milk = R.choices(['buffalo', 'mixed', 'cow'], [50, 25, 25])[0]
        cattle = R.choice([2, 3, 4, 5, 6, 6, 8, 10, 12, 15, 18, 25])
        base = re.sub(r'[^a-z]', '', name.lower().replace('muhammad', 'm').replace('haji ', '').replace('hafiz ', ''))
        pool.append({
            'slug': f"f{FIRST_SLUG + i:03d}", 'region': region, 'full_name': name, 'female': female, 'age': R.randint(24, 68), 'phone': p,
            'email': f"{base[:18]}{R.randint(100, 9999)}@gmail.com",
            'cnic_tail': f"{R.randint(1000000, 9999999)}-{R.choice([2, 4, 6, 8]) if female else R.choice([1, 3, 5, 7, 9])}",
            'address': R.choice(['Near Jamia Masjid', 'Main bazaar road', 'Near government school', 'Behind the union council office',
                                 'Street 2, near the canal bridge', 'Near the BHU dispensary', 'Dera next to the tube well']),
            'farm_name': R.choice(MF.FARMS).format(s=name.split()[-1]) if R.random() < 0.45 else None,
            'milk_type': milk, 'cattle': cattle, 'litres': round(cattle * {'buffalo': 7, 'cow': 10, 'mixed': 8}[milk] * R.uniform(0.55, 0.8)),
            'notes': R.choice(MF.NOTES) if R.random() < 0.7 else None,
            # hours ago: joined the app, approved by the admin, asked the center
            'joined_h': round(R.uniform(150, 600), 2), 'approved_h': round(R.uniform(30, 140), 2), 'asked_h': round(R.uniform(0.5, 28), 2),
            'seed': R.randint(1, 10**9),
        })
    (HERE / 'farmers_for_every_center.json').write_text(json.dumps(pool, indent=1, ensure_ascii=False))

    # the cities the earlier roster knows: cnic code, map point and villages
    cities = {c.lower(): {'code': v[2], 'lat': v[0], 'lng': v[1], 'region': FIRST_REGIONS[c], 'villages': v[3]} for c, v in MF.CITIES.items()}
    cities.update({c.lower(): {'code': v[2], 'lat': v[0], 'lng': v[1], 'region': v[3], 'villages': v[4]} for c, v in MF.MORE.items()})
    write_sql(pool, cities)
    draw(pool)


def draw(pool):
    from playwright.sync_api import sync_playwright
    out = ROOT / 'public' / 'farmers'
    with sync_playwright() as p:
        br = p.chromium.launch()
        pg = br.new_page(viewport={'width': 400, 'height': 400})
        for f in pool:
            pg.set_content(f'<html><body style="margin:0">{DP.portrait(f)}</body></html>')
            pg.screenshot(path=str(out / f"{f['slug']}.jpg"), type='jpeg', quality=82, clip={'x': 0, 'y': 0, 'width': 400, 'height': 400})
        br.close()
    print(len(pool), 'portraits in', out)


def write_sql(pool, cities):
    q = lambda x: json.dumps(x, ensure_ascii=False).replace("'", "''")
    sql = f"""-- new farmers from the ApnaDairy app ask EVERY milk center to take their milk, so every area manager has farmer requests.
-- made with supabase/seed/make_center_requests.py; names, phones and cnic numbers are made up and the pictures
-- (public/farmers/f179.jpg onwards) are drawn.
-- each farmer is made in the center's own city, approved by the admin, and sends one request to that center.
-- run after 45_farmer_app.sql, once the super admin exists. safe to run again: a center that already has the number
-- below of farmers waiting gets no more; run it again after answering requests to top the centers up.
-- change the number of waiting requests each center should have here:
select set_config('seed.per_center', '5', false);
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

create or replace function pg_temp.ask_center(f jsonb, c public.area_managers, n integer)
returns void
language plpgsql
as $$
declare
  v_id    uuid := gen_random_uuid();
  v_admin uuid := (select id from public.profiles where role = 'super_admin' and status = 'active' order by created_at limit 1);
  v_city  jsonb := pg_temp.cities() -> lower(trim(c.city));
  v_vill  text[] := coalesce(nullif(array(select jsonb_array_elements_text(v_city->'villages')), '{{}}'),
                             array['Islampura', 'Noorpur', 'Rehmanabad', 'Dhok Syedan', 'Nai Abadi', 'Chak 12', 'Ghousia Colony', 'Shadman Town']);
  v_village text := v_vill[1 + (n % cardinality(v_vill))];
  v_code  text := coalesce(v_city->>'code', '3' || lpad((10000 + abs(hashtext(lower(c.city))) % 89999)::text, 4, '0'));
  v_lat   float8 := coalesce(c.latitude, (v_city->>'lat')::float8, 31.5) + (random() - 0.5) * 0.2;
  v_lng   float8 := coalesce(c.longitude, (v_city->>'lng')::float8, 74.3) + (random() - 0.5) * 0.2;
  v_join  timestamptz := now() - ((f->>'joined_h')::numeric * interval '1 hour');
  v_ok    timestamptz := now() - ((f->>'approved_h')::numeric * interval '1 hour');
  v_ask   timestamptz := now() - ((f->>'asked_h')::numeric * interval '1 hour');
  v_kind  text := case f->>'milk_type' when 'buffalo' then 'buffaloes' when 'cow' then 'cows' else 'cows and buffaloes' end;
  v_note  text;
begin
  -- the account and the details sent from the app, already approved by the admin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', f->>'email',
          extensions.crypt(gen_random_uuid()::text || clock_timestamp()::text, extensions.gen_salt('bf')), v_join,
          '{{"provider": "email", "providers": ["email"]}}',
          jsonb_build_object('role', 'farmer', 'full_name', f->>'full_name', 'phone', f->>'phone'), v_join, v_ok, '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', f->>'email', 'email_verified', true), 'email', v_ask, v_join, v_ok);
  update public.profiles set created_at = v_join, updated_at = v_ok where id = v_id;
  insert into public.farmer_profiles (user_id, photo_path, city, village, address, latitude, longitude, farm_name, milk_type,
                                      cattle_count, daily_litres, notes, submitted_at, cnic, app_managed, verified_by, verified_at, created_at, updated_at)
  values (v_id, '/farmers/' || (f->>'slug') || '.jpg', c.city, v_village, (f->>'address') || ', ' || v_village, round(v_lat::numeric, 5), round(v_lng::numeric, 5),
          f->>'farm_name', (f->>'milk_type')::milk_kind, (f->>'cattle')::int, (f->>'litres')::numeric, f->>'notes',
          v_join + interval '10 minutes', v_code || '-' || (f->>'cnic_tail'), true, v_admin, v_ok, v_join, v_ok);

  -- the request to this center (made before the farmer is active, so the app does not pick another center)
  v_note := (array[
    format('Assalam o Alaikum. I have %s %s and can bring about %s litres every day.', f->>'cattle', v_kind, f->>'litres'),
    format('I keep %s %s in %s. Fresh milk every morning, about %s litres.', f->>'cattle', v_kind, v_village, f->>'litres'),
    format('Salam. Looking for a center that tests the milk and pays on time. %s litres a day from my %s.', f->>'litres', v_kind),
    format('I can bring my milk to %s before 7 am. %s %s, about %s litres a day.', c.center_name, f->>'cattle', v_kind, f->>'litres')
  ])[1 + floor(random() * 4)::int];
  insert into public.farmer_requests (farmer_id, area_manager_id, note, created_at) values (v_id, c.id, v_note, v_ask);
  update public.profiles set status = 'active', updated_at = v_ok where id = v_id;
  insert into public.notifications (user_id, kind, title, body, link, created_at)
  values (c.user_id, 'farmer_request', (f->>'full_name') || ' wants to sell milk to you',
          'Open Farmers to see their details and accept or decline.', '/manager/farmers?tab=requests', v_ask);
end;
$$;

do $$
declare
  v_pool  jsonb := '{q(pool)}'::jsonb;
  v_each  integer := greatest(1, least(20, current_setting('seed.per_center')::int));
  c       public.area_managers;
  v_need  integer;
  v_made  integer := 0;
  v_k     integer;
  v_region text;
  f       jsonb;
begin
  for c in select a.* from public.area_managers a join public.profiles o on o.id = a.user_id and o.status = 'active'
            where a.type = 'milk_center' and a.verification_status = 'active' order by a.created_at
  loop
    v_k := (select count(*) from public.farmer_requests r where r.area_manager_id = c.id and r.status = 'pending');
    v_need := v_each - v_k;
    v_region := coalesce(pg_temp.cities() -> lower(trim(c.city)) ->> 'region', 'punjab');
    while v_need > 0 loop
      -- the next farmer not used yet, from the center's own region if one is left
      select x into f from jsonb_array_elements(v_pool) with ordinality t(x, i)
       where not exists (select 1 from auth.users u where lower(u.email) = lower(x->>'email'))
       order by (x->>'region' = v_region) desc, i limit 1;
      if f is null then
        raise notice 'all % farmers of this script are used; % more requests were not made', jsonb_array_length(v_pool), v_need;
        return;
      end if;
      perform pg_temp.ask_center(f, c, v_k);
      v_k := v_k + 1;
      v_need := v_need - 1;
      v_made := v_made + 1;
    end loop;
  end loop;
  raise notice '% new farmers sent requests', v_made;
end $$;

-- every milk center and the farmers waiting for its answer
select a.center_name, a.city, count(r.id) filter (where r.status = 'pending') as farmers_waiting
  from public.area_managers a
  left join public.farmer_requests r on r.area_manager_id = a.id
 where a.type = 'milk_center' and a.verification_status = 'active'
 group by a.id, a.center_name, a.city order by a.city, a.center_name;
"""
    (HERE / 'farmer_requests_every_center.sql').write_text(sql)
    print('wrote farmer_requests_every_center.sql with', len(pool), 'farmers to choose from')


if __name__ == '__main__':
    main()
