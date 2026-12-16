-- full demo data for the presentation. run demo/clean_start.sql first, then this whole file in the supabase sql editor.
-- to make it again: run clean_start.sql, then this file again.
--
-- step 1: put the demo password on the next line (at least 8 letters and numbers). every demo account signs in with it.
--         do not commit the file with your password in it.
select set_config('demo.password', 'PUT-YOUR-DEMO-PASSWORD-HERE', false);
-- step 2: the main milk center you show live (the extra things waiting to be clicked are at this center).
--         a new demo center is made with this email; to use a real center account instead, put its email here.
select set_config('demo.live_center', 'bismillah@apnadairy.test', false);
set statement_timeout = 0;
-- businesses can show a photo (the demo ones use pictures hosted with the website)
alter table public.business_profiles add column if not exists photo_path text;

-- the sample papers of the demo shop and hotel waiting for approval are pictures on the website (/demo/...), not uploads.
-- count them as sent papers so the admin can approve them live. a real user cannot save such a path: their papers
-- must sit in their own storage folder (policy "docs: insert own")
create or replace function public.has_required_docs(p_user uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select not exists (
    select 1 from unnest(public.required_doc_types((select role from profiles where id = p_user))) t(doc_type)
     where not exists (
       select 1 from verification_documents v
        where v.user_id = p_user and v.doc_type::text = t.doc_type
          and ((split_part(v.file_path, '/', 1) = p_user::text
                and exists (select 1 from storage.objects o where o.bucket_id = 'verification-docs' and o.name = v.file_path))
               or v.file_path like '/demo/docs/%' or v.file_path like '/demo/shops/%')));
$$;
--
-- what you get (all demo emails end in @apnadairy.test, so no email is ever sent to them; they get bell alerts only)
--   the main center (Bismillah Doodh Dahi Shop, G-11 Islamabad), 6 more milk shops (Islamabad 2, Rawalpindi 2, Lahore, Faisalabad) with photos,
--   a desi ghee seller, and a center waiting for approval
--   10 farmers per center (with photos) and 30 days of milk tested by the iot device and the ai, offers, payments
--   30 customers and 10 riders: a month of app orders, deliveries, ratings, reviews and chats
--   7 businesses (a hilltop restaurant, a bakery, a hostel, a hotel waiting for approval ...): bulk requests, bids, deliveries, reviews
--   bills, support tickets, farmers rating their centers, and recent alerts in every bell
--   waiting for you to click: farmer and rider applications, farmers asking to join your center, a new order that needs
--   a rider, an order on the way, milk offers waiting for the farmer, a payment dispute, open complaints and bulk requests

-- ---------- helpers for this script only (gone when the session ends) ----------
create or replace function pg_temp.demo_user(p_email text, p_meta jsonb, p_days int default 60)
returns uuid language plpgsql as $$
declare v_id uuid := gen_random_uuid(); v_at timestamptz := now() - make_interval(days => p_days);
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', p_email,
          current_setting('demo.hash'), v_at, '{"provider": "email", "providers": ["email"], "demo": true}', p_meta,
          v_at, v_at, '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', p_email, 'email_verified', true), 'email', v_at, v_at, v_at);
  update public.profiles set created_at = v_at, updated_at = v_at where id = v_id;
  return v_id;
end $$;

-- pakistan time on a day relative to today
create or replace function pg_temp.pk(p_days int, p_time time)
returns timestamptz language sql as $$
  select (((now() at time zone 'Asia/Karachi')::date + p_days) + p_time) at time zone 'Asia/Karachi';
$$;

-- a mobile number that is the same on every run
create or replace function pg_temp.phone(n int)
returns text language sql as $$
  select '03' || (array['00','01','02','05','11','12','13','21','22','33','34','35','36','45','46','47'])[1 + n % 16]
         || lpad(((n * 7919 + 1234567) % 10000000)::text, 7, '0');
$$;

-- a demo identity card number
create or replace function pg_temp.cnic(n int)
returns text language sql as $$
  select (array['37405','61101','35202','33100'])[1 + n % 4] || '-' || lpad(((n * 104729 + 7654321) % 10000000)::text, 7, '0') || '-' || (1 + n % 9)::text;
$$;

do $$
declare
  v_pw    text := current_setting('demo.password', true);
  v_admin uuid;
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  s       public.platform_settings;
  -- the real center shown live
  v_live  uuid; v_live_user uuid; v_live_city text; v_live_lat float8; v_live_lng float8;
  -- centers
  c_email  text[] := array['hafiz@apnadairy.test','madina@apnadairy.test','alaziz@apnadairy.test','mashallah@apnadairy.test','lassi@apnadairy.test','sindh@apnadairy.test'];
  c_owner  text[] := array['Hafiz Naveed Ahmed','Asad Mehmood','Abdul Aziz Qureshi','Tariq Mahmood Abbasi','Malik Shahbaz','Rana Asif'];
  c_phone  text[] := array['0321 5550101','0333 5550102','0300 5550103','0345 5550104','0302 4550105','0301 6550106'];
  c_name   text[] := array['Hafiz Milk & Dahi Shop','Madina Doodh Dahi Shop','Al-Aziz Milk Shop','Mashallah Milk Centre','Karachi Doodh Dahi House','Sindh Doodh Dahi Shop'];
  c_city   text[] := array['Islamabad','Islamabad','Rawalpindi','Rawalpindi','Lahore','Faisalabad'];
  c_addr   text[] := array['Shop 14, G-9 Markaz','Shop 6, I-8 Markaz','Bank Road, Saddar','Commercial Market, Satellite Town','Main Bazaar, Ichhra','D Ground, People''s Colony'];
  c_lat    float8[] := array[33.6886, 33.6681, 33.5973, 33.6402, 31.5316, 31.4297];
  c_lng    float8[] := array[73.0316, 73.0752, 73.0521, 73.0718, 74.3180, 73.0795];
  c_tag    text[] := array['Khalis doodh aur dahi, G-9 Markaz','Madina ka khalis doodh, I-8 Markaz','Saddar ka purana doodh wala, ab app par',
                           'Satellite Town ka tested doodh, ghar tak','Garha doodh aur lassi, Ichhra Lahore','Taza doodh, seedha gaon se'];
  centers  uuid[] := '{}'; ccity text[] := '{}'; clat float8[] := '{}'; clng float8[] := '{}'; cdev text[] := '{}'; cname text[] := '{}'; cuser uuid[] := '{}';
  v_ghee uuid; v_ghee_user uuid;
  -- people
  male text[] := array['Muhammad Aslam','Ghulam Rasool','Allah Ditta','Bashir Ahmed','Nazir Hussain','Rafiq Ahmed','Abdul Sattar','Manzoor Ali',
    'Shaukat Ali','Zahid Iqbal','Raja Mushtaq','Qamar Zaman','Sardar Akram','Liaqat Ali','Mehboob Alam','Iftikhar Ahmed','Javed Iqbal',
    'Pervez Akhtar','Tariq Mehmood','Arshad Khan','Muhammad Riaz','Ghulam Abbas','Khadim Hussain','Sajjad Haider','Abdul Majeed',
    'Noor Muhammad','Fazal Din','Muhammad Boota','Haji Akbar','Mumtaz Ahmed','Nawaz Gondal','Ijaz Ahmed','Abdul Rehman','Mukhtar Ahmed',
    'Sultan Mehmood','Zulfiqar Ali','Muhammad Ashraf','Sher Muhammad','Rab Nawaz','Malik Yousaf','Faiz Rasool','Muhammad Saleem',
    'Akram Bhatti','Ghulam Murtaza','Ahmad Yar','Khalid Mehmood','Shabbir Hussain','Amjad Ali','Waris Ali','Hafiz Naeem','Muhammad Anwar',
    'Taj Din','Abdul Ghafoor','Lal Khan','Mushtaq Ahmed','Nasir Mehmood','Asghar Ali','Shahid Iqbal','Umar Daraz','Muhammad Hanif'];
  female text[] := array['Rubina Bibi','Naseem Akhtar','Shamim Bibi','Parveen Akhtar','Zubaida Begum','Nusrat Bibi','Kausar Parveen','Sughran Bibi','Razia Sultana','Nasreen Akhtar'];
  women_faces int[] := array[6, 9, 16];
  v_isb text[] := array['Tarlai Kalan','Bhara Kahu','Sihala','Kirpa','Shah Allah Ditta','Golra Sharif','Chak Shahzad','Alipur Frash'];
  v_rwp text[] := array['Chak Beli Khan','Adiala','Rawat','Gorakhpur','Dhok Hassu','Morgah','Chakri','Bagga Sheikhan'];
  v_lhr text[] := array['Manga Mandi','Raiwind','Kahna Nau','Bedian','Barki','Lalyani','Jallo','Sundar'];
  v_fsd text[] := array['Chak 7 JB','Chak 208 RB','Khurrianwala','Dijkot','Chak 73 RB','Makkuana','Thikriwala','Satiana'];
  villages text[];
  types milk_kind[] := array['buffalo','buffalo','cow','buffalo','cow','mixed','buffalo','cow','mixed','cow']::milk_kind[];
  bases numeric[] := array[30,20,24,12,22,16,35,15,12,20];
  -- farmers made here
  f_id uuid[] := '{}'; f_user uuid[] := '{}'; f_center int[] := '{}'; f_type milk_kind[] := '{}'; f_base numeric[] := '{}'; f_name text[] := '{}'; f_method text[] := '{}';
  -- customers and riders
  cu_name text[] := array['Ayesha Khan','Bilal Ahmed','Sana Tariq','Usman Ali','Hira Malik','Hamza Sheikh','Zainab Raza','Saad Qureshi','Mariam Iqbal','Ali Raza',
    'Fatima Noor','Imran Butt','Kiran Javed','Noor Fatima','Adeel Shah','Mehwish Ali','Kashif Nawaz','Rabia Saleem','Waqar Malik','Nida Hameed',
    'Sadia Rauf','Faisal Mehmood','Amna Siddiqui','Hassan Raza','Maryam Akhtar','Owais Khan','Sidra Batool','Junaid Akram','Areeba Fatima','Talha Rasheed'];
  cu_city text[] := array['Islamabad','Islamabad','Islamabad','Islamabad','Islamabad','Islamabad','Islamabad','Islamabad','Islamabad','Islamabad',
    'Rawalpindi','Rawalpindi','Rawalpindi','Rawalpindi','Rawalpindi','Rawalpindi','Rawalpindi','Rawalpindi',
    'Lahore','Lahore','Lahore','Lahore','Lahore','Lahore','Faisalabad','Faisalabad','Faisalabad','Faisalabad','Faisalabad','Faisalabad'];
  a_isb text[] := array['House 21, Street 12, G-9/3','Flat 4, Block B, I-8/2','House 7, Street 34, G-10/1','House 55, Street 3, F-10/2','House 12, Street 8, I-9/4',
    'House 9, Street 21, G-9/1','Flat 12, Gulberg Greens','House 40, Street 6, I-8/3','House 3, Street 17, G-11/2','House 66, Street 2, F-11/1'];
  a_rwp text[] := array['House 88, Street 5, Satellite Town B Block','Flat 2, Bank Road, Saddar','House 14, Lane 3, Peshawar Road','House 23, Street 9, Gulraiz',
    'House 5, Street 1, Westridge','House 31, Chaklala Scheme 3','House 17, Street 4, Muslim Town','House 2, Dhoke Kashmirian'];
  a_lhr text[] := array['House 30, Street 2, Ichhra','House 9, Block C, Shadman','House 44, Muslim Town','Flat 6, Gulberg III','House 12, Samanabad','House 70, Johar Town'];
  a_fsd text[] := array['House 45, People''s Colony No 1','House 3, Madina Town Block Z','House 19, Gulberg Road','House 8, Susan Road','House 27, Batala Colony','House 11, Jinnah Colony'];
  cust uuid[] := '{}'; cust_city text[] := '{}'; cust_addr text[] := '{}'; cust_nm text[] := '{}'; cust_ph text[] := '{}';
  r_name text[] := array['Waseem Akram','Usman Ghani','Zeeshan Haider','Kashif Mehmood','Adnan Shah','Faizan Ali','Hamza Riaz','Saqib Javed','Moeen Akhtar','Junaid Iqbal'];
  r_city text[];
  r_state text[] := array['active','active','active','active','active','active','active','pending','pending','rejected'];
  riders uuid[] := '{}';
  -- businesses
  b_email text[] := array['grill@apnadairy.test','bakery@apnadairy.test','hostel@apnadairy.test','nashta@apnadairy.test','mithai@apnadairy.test','raja@apnadairy.test','hotel@apnadairy.test'];
  b_owner text[] := array['Ayesha Siddiqui','Farhan Qureshi','Sana Javed','Mian Abdul Waheed','Haji Siddique','Raja Zafar','Kamran Javed'];
  b_phone text[] := array['0345 5019922','0312 5208833','0333 5214477','0321 4217788','0300 6551234','0301 5129090','0301 5447761'];
  b_name  text[] := array['Margalla Grill','Baked Artisan Bakery & Cafe','The Travelers Hostel','Lahori Nashta House','Faisal Mithai Corner','Raja Sweets & Bakers','Islamabad Hotel'];
  b_type  text[] := array['restaurant','bakery','hotel','restaurant','shop','bakery','hotel'];
  b_city  text[] := array['Islamabad','Rawalpindi','Islamabad','Lahore','Faisalabad','Rawalpindi','Islamabad'];
  b_addr  text[] := array['Pir Sohawa Road, Margalla Hills','Bank Road, Saddar','Street 22, F-6/2','Gawalmandi Food Street','Clock Tower, Kutchery Bazaar','Murree Road, Committee Chowk','Park Road, Chak Shahzad'];
  biz uuid[] := '{}'; v_real_biz uuid; v_real_cust uuid;
  -- work variables
  k int; j int; i int; d int; n int := 0; fi int := 0; mi int := 0; face int; v_fem boolean;
  u uuid; c uuid; x uuid; y uuid; o uuid; t uuid; r uuid; v_f uuid;
  v_name text; v_city text; v_mt milk_kind; v_lat float8; v_lng float8;
  v_ts timestamptz; v_shift milk_shift; v_qty numeric; v_temp numeric; v_ph numeric; v_ec numeric; v_rnd numeric;
  v_dec text; v_reason text; v_status collection_status; v_quality quality_grade; v_score int; v_shelf numeric; v_water numeric; v_wchance numeric;
  v_rate numeric; v_price numeric; v_reading uuid; v_coll uuid; v_cnt int;
  v_amount numeric; v_litres numeric; v_ids uuid[]; v_pid uuid; v_pstatus payout_status; v_pt timestamptz;
  v_order uuid; v_total numeric; v_fee numeric; v_rider uuid; v_deliv boolean; v_pay text; v_ostat shop_order_status; v_cu int; v_p record;
  v_rating int; v_walk numeric; v_list numeric;
  v_reviews5 text[] := array['Doodh bilkul khalis tha, malai bohat achi aayi.','Always fresh and on time. Best milk shop in our area.','Rider was polite, milk was still cold.',
    'Buffalo milk is thick and pure, my family loves it.','The test report in the app gives real peace of mind.','Ordered at 7 am, delivered by 7:40. Great service.'];
  v_reviews4 text[] := array['Good quality milk, delivery was a little late.','Fresh milk, price is fair for the quality.','Achi quality hai, bas packing behtar ho sakti hai.','Good taste, will keep ordering.'];
  v_reviews3 text[] := array['Milk was fine but came an hour late.','Okay quality, a bit thin today.'];
  v_replies text[] := array['Shukriya! Hamesha isi tarah taza doodh milega.','Thank you, we are glad you liked it.','Sorry for the delay, we have added another rider in the morning.'];
  v_center_rev text[] := array['Milk is tested in front of us and the price is fair.','Payment comes on time. Staff is respectful.','Good center, the test result is shown on the screen.',
    'Fair rate for buffalo milk. Better than the local gawala.','Quick testing in the morning, no long waiting.','Rate is fair and payment is always on time.'];
begin
  -- ---------- 0. checks ----------
  if v_pw is null or v_pw like 'PUT-YOUR-%' or char_length(v_pw) < 8 or v_pw !~ '[0-9]' or v_pw !~ '[A-Za-z]' then
    raise exception 'put your own demo password (at least 8 letters and numbers) on the set_config line at the top of this file';
  end if;
  if exists (select 1 from auth.users where email like '%@apnadairy.test') then
    raise exception 'demo accounts already exist. run demo/clean_start.sql first, then this file again';
  end if;
  select id into v_admin from profiles where role = 'super_admin' and status = 'active' order by created_at limit 1;
  if v_admin is null then raise exception 'no active super admin found'; end if;
  perform set_config('demo.hash', extensions.crypt(v_pw, extensions.gen_salt('bf')), false);
  select * into s from platform_settings limit 1;
  perform setseed(0.31);

  -- the main center: a new demo account, unless the email belongs to a real center
  if lower(current_setting('demo.live_center', true)) like '%@apnadairy.test' then
    u := pg_temp.demo_user(lower(current_setting('demo.live_center', true)), '{"role":"area_manager","full_name":"Ahmed Raza","phone":"0333 5550108","manager_type":"milk_center","center_name":"Bismillah Doodh Dahi Shop","city":"Islamabad","address":"Shop 3, G-11 Markaz"}', 64);
    update area_managers set latitude = 33.6687, longitude = 72.9970, is_demo = true, created_at = now() - interval '64 days' where user_id = u;
  end if;
  select a.id, a.user_id, a.city, a.latitude, a.longitude into v_live, v_live_user, v_live_city, v_live_lat, v_live_lng
    from area_managers a join profiles p on p.id = a.user_id
   where lower(p.email) = lower(current_setting('demo.live_center', true)) and a.type = 'milk_center';
  if v_live is null then
    raise notice 'the live center % is not a milk center account, so it gets no demo data', current_setting('demo.live_center', true);
  else
    update profiles set status = 'active' where id = v_live_user;
    update area_managers set verification_status = 'active', verified_by = coalesce(verified_by, v_admin),
           verified_at = coalesce(verified_at, now() - interval '60 days'), docs_submitted_at = coalesce(docs_submitted_at, now() - interval '61 days')
     where id = v_live;
    v_live_city := initcap(trim(coalesce(nullif(v_live_city, 'unknown'), 'Islamabad')));
    v_live_lat := coalesce(v_live_lat, case v_live_city when 'Rawalpindi' then 33.6008 when 'Lahore' then 31.5204 when 'Faisalabad' then 31.4187 else 33.6938 end);
    v_live_lng := coalesce(v_live_lng, case v_live_city when 'Rawalpindi' then 73.0679 when 'Lahore' then 74.3587 when 'Faisalabad' then 73.0791 else 73.0652 end);
  end if;

  -- ---------- 1. milk centers ----------
  for k in 1..6 loop
    u := pg_temp.demo_user(c_email[k], jsonb_build_object('role', 'area_manager', 'full_name', c_owner[k], 'phone', c_phone[k],
           'manager_type', 'milk_center', 'center_name', c_name[k], 'city', c_city[k], 'address', c_addr[k]), 62);
    update profiles set status = 'active' where id = u;
    update area_managers set verification_status = 'active', verified_by = v_admin, verified_at = now() - interval '55 days',
           docs_submitted_at = now() - interval '57 days', latitude = c_lat[k], longitude = c_lng[k], is_demo = true, created_at = now() - interval '62 days'
     where user_id = u returning id into c;
    insert into iot_devices (serial, area_manager_id, db_url, path, label, is_active, demo_readings, created_at)
    values ('AD-IOT-' || (100 + k), c, 'https://apnadairy-demo.invalid', 'Result', 'Counter tester', true, true, now() - interval '55 days')
    on conflict (serial) do update set area_manager_id = excluded.area_manager_id, demo_readings = true, is_active = true;
    insert into center_settings (area_manager_id, device_serial) values (c, 'AD-IOT-' || (100 + k))
    on conflict (area_manager_id) do update set device_serial = excluded.device_serial;
    insert into shop_profiles (area_manager_id, tagline, description, phone, whatsapp, opening_hours, delivery_radius_km)
    values (c, c_tag[k], 'Milk is bought from farmers in nearby villages twice a day and every can is tested with the ApnaDairy IoT tester before it is sold.',
            c_phone[k], c_phone[k], 'Every day, 5:30 am to 10:00 pm', 6)
    on conflict (area_manager_id) do update set tagline = excluded.tagline, description = excluded.description, phone = excluded.phone, whatsapp = excluded.whatsapp;
    centers := centers || c; cuser := cuser || u; ccity := ccity || c_city[k]; clat := clat || c_lat[k]; clng := clng || c_lng[k];
    cdev := cdev || ('AD-IOT-' || (100 + k)); cname := cname || c_name[k];
  end loop;

  if v_live is not null then
    centers := centers || v_live; cuser := cuser || v_live_user; ccity := ccity || v_live_city; clat := clat || v_live_lat; clng := clng || v_live_lng;
    cname := cname || (select center_name from area_managers where id = v_live);
    x := null;
    select serial into v_name from iot_devices where area_manager_id = v_live order by created_at limit 1;
    if v_name is null then
      v_name := 'AD-IOT-107';
      insert into iot_devices (serial, area_manager_id, db_url, path, label, is_active, demo_readings, created_at)
      values (v_name, v_live, 'https://apnadairy-demo.invalid', 'Result', 'Counter tester', true, true, now() - interval '55 days')
      on conflict (serial) do update set area_manager_id = excluded.area_manager_id;
      insert into center_settings (area_manager_id, device_serial) values (v_live, v_name)
      on conflict (area_manager_id) do update set device_serial = excluded.device_serial;
    end if;
    cdev := cdev || v_name;
    insert into shop_profiles (area_manager_id, tagline, description, phone, whatsapp, opening_hours, delivery_radius_km)
    values (v_live, 'Tested fresh milk, delivered to your door', 'Milk from our own farmers, tested with the ApnaDairy IoT tester and the AI before it is sold.',
            (select phone from profiles where id = v_live_user), (select phone from profiles where id = v_live_user), 'Every day, 6:00 am to 10:00 pm', 7)
    on conflict (area_manager_id) do nothing;
  end if;

  -- the desi ghee seller and a center waiting for approval
  v_ghee_user := pg_temp.demo_user('ghee@apnadairy.test', '{"role":"area_manager","full_name":"Bilal Ahmed","phone":"0300 5302218","manager_type":"byproduct","center_name":"Bilal Desi Ghee House","city":"Rawalpindi","address":"Shop 7, Raja Bazaar"}', 62);
  update profiles set status = 'active' where id = v_ghee_user;
  update area_managers set verification_status = 'active', verified_by = v_admin, verified_at = now() - interval '50 days', docs_submitted_at = now() - interval '52 days',
         latitude = 33.6153, longitude = 73.0612, is_demo = true where user_id = v_ghee_user returning id into v_ghee;
  insert into shop_profiles (area_manager_id, tagline, description, phone, whatsapp, opening_hours, delivery_radius_km)
  values (v_ghee, 'Asli desi ghee, Raja Bazaar se', 'A family dairy shop since 1998. Ghee, makhan, dahi and paneer made fresh in our own kitchen.',
          '0300 5302218', '0300 5302218', 'Every day, 8:00 am to 10:00 pm', 8)
  on conflict (area_manager_id) do nothing;
  insert into products (area_manager_id, name, category, unit, price, stock_qty, made_on, expires_on, description, created_at) values
    (v_ghee, 'Desi ghee (pure buffalo)', 'ghee', 'kg', 2400, 38, v_today - 6, v_today + 170, 'Made the old way from buffalo makhan, slow cooked in small batches.', now() - interval '45 days'),
    (v_ghee, 'White makhan', 'butter', 'kg', 1500, 22, v_today - 2, v_today + 12, 'Fresh churned white butter, unsalted.', now() - interval '45 days'),
    (v_ghee, 'Thick dahi', 'yogurt', 'kg', 260, 55, v_today, v_today + 4, 'Set overnight in clay pots from buffalo milk.', now() - interval '45 days'),
    (v_ghee, 'Fresh paneer', 'cheese', 'kg', 1800, 12, v_today - 1, v_today + 6, 'Soft cottage cheese, made every morning.', now() - interval '40 days'),
    (v_ghee, 'Malai (fresh cream)', 'cream', 'kg', 950, 9, v_today, v_today + 3, 'Thick malai skimmed from boiled buffalo milk.', now() - interval '40 days'),
    (v_ghee, 'Meethi lassi', 'lassi', 'litre', 220, 30, v_today, v_today + 2, 'Sweet lassi with a layer of malai.', now() - interval '30 days');

  u := pg_temp.demo_user('khyber@apnadairy.test', '{"role":"area_manager","full_name":"Zubair Khan Swati","phone":"0312 5550107","manager_type":"milk_center","center_name":"Khyber Milk & Dahi Shop","city":"Abbottabad","address":"Main Mansehra Road, Supply Bazaar"}', 2);
  update area_managers set docs_submitted_at = now() - interval '20 hours', latitude = 34.1488, longitude = 73.2115 where user_id = u;

  -- shop photos (hosted with the website): the cover first
  for k in 1..cardinality(centers) loop
    continue when exists (select 1 from shop_photos where area_manager_id = centers[k]);
    insert into shop_photos (area_manager_id, path, caption, sort, created_at)
    select centers[k], '/demo/shops/shop_' || lpad(t.ph::text, 2, '0') || '.jpg', null, (t.pos - 1)::int, now() - interval '50 days'
      from unnest(case k when 1 then array[6, 12] when 2 then array[7, 13] when 3 then array[8] when 4 then array[10, 14]
                         when 5 then array[5] when 6 then array[4] else array[9, 15, 11] end) with ordinality as t(ph, pos);
  end loop;
  insert into shop_photos (area_manager_id, path, sort) values (v_ghee, '/demo/shops/shop_02.jpg', 0);
  insert into shop_photos (area_manager_id, path, sort) select id, '/demo/shops/shop_03.jpg', 0 from area_managers where user_id = u;
  -- its papers (sample pictures hosted with the website), so the admin can check and approve it live
  insert into verification_documents (user_id, doc_type, file_path, file_name, mime_type, size_bytes, uploaded_at)
  select u, dt::document_type, case dt when 'shop_photo' then '/demo/shops/shop_03.jpg' else '/demo/docs/' || dt || '.jpg' end || '?for=khyber', dt || '.jpg', 'image/jpeg', 45000, now() - interval '21 hours'
    from unnest(array['cnic_front','cnic_back','business_registration','utility_bill','shop_photo','bank_statement']) dt;

  -- ---------- 2. farmers (10 per center, with photos) ----------
  for k in 1..cardinality(centers) loop
    villages := case ccity[k] when 'Rawalpindi' then v_rwp when 'Lahore' then v_lhr when 'Faisalabad' then v_fsd else v_isb end;
    for j in 0..9 loop
      face := case when k = 7 then (array[21, 22, 23, 24, 25, 26, 27, 9, 2, 13])[j + 1] else ((k * 3 + j) % 20) + 1 end;
      v_fem := face = any(women_faces);
      if v_fem then fi := fi + 1; v_name := female[1 + (fi - 1) % 10]; else mi := mi + 1; v_name := male[1 + (mi - 1) % 60]; end if;
      n := n + 1;
      v_mt := types[j + 1];
      if k = 7 and j = 2 then v_mt := 'mixed'; end if;
      v_lat := clat[k] + (random() - 0.5) * 0.12; v_lng := clng[k] + (random() - 0.5) * 0.12;
      u := pg_temp.demo_user(lower(regexp_replace(v_name, '[^A-Za-z]+', '.', 'g')) || n || '@apnadairy.test',
             jsonb_build_object('role', 'farmer', 'full_name', v_name, 'phone', pg_temp.phone(1000 + n), 'city', ccity[k]), 58);
      update profiles set status = 'active' where id = u;
      insert into farmer_profiles (user_id, photo_path, city, village, address, latitude, longitude, farm_name, milk_type, cattle_count, daily_litres,
                                   submitted_at, verified_by, verified_at, created_at, updated_at, cnic, app_managed)
      values (u, '/demo/farmers/farmer_' || lpad(face::text, 2, '0') || '.jpg', ccity[k], villages[1 + (n % 8)], villages[1 + (n % 8)] || ', near the main road',
              v_lat, v_lng, split_part(v_name, ' ', 2) || ' Dairy Farm', v_mt, 2 + floor(bases[j + 1] / 3)::int + (k % 3), bases[j + 1] + (k % 3),
              now() - interval '57 days', v_admin, now() - interval '56 days', now() - interval '58 days', now() - interval '56 days', pg_temp.cnic(n), false);
      perform set_config('apnadairy.farmer_link', 'on', true);
      insert into farmers (area_manager_id, profile_id, full_name, phone, village, milk_type, cattle_count, is_active, created_at)
      values (centers[k], u, v_name, pg_temp.phone(1000 + n), villages[1 + (n % 8)], v_mt, 2 + floor(bases[j + 1] / 3)::int + (k % 3), true, now() - interval '54 days')
      returning id into v_f;
      perform set_config('apnadairy.farmer_link', 'off', true);
      insert into farmer_requests (farmer_id, area_manager_id, status, created_at, answered_at)
      values (u, centers[k], 'accepted', now() - interval '55 days', now() - interval '54 days');
      f_id := f_id || v_f; f_user := f_user || u; f_center := f_center || k; f_type := f_type || v_mt;
      f_base := f_base || (bases[j + 1] + (k % 3)); f_name := f_name || v_name;
      f_method := f_method || (array['jazzcash','easypaisa','bank','cash','jazzcash'])[1 + n % 5];
    end loop;
  end loop;

  -- three farmers waiting for the admin, and (for the live center) two approved farmers asking to join it
  for i in 1..3 loop
    v_name := (array['Muhammad Irfan','Ghulam Haider','Nasreen Bibi'])[i];
    v_city := (array['Islamabad','Rawalpindi','Islamabad'])[i];
    u := pg_temp.demo_user(lower(regexp_replace(v_name, '[^A-Za-z]+', '.', 'g')) || (900 + i) || '@apnadairy.test',
           jsonb_build_object('role', 'farmer', 'full_name', v_name, 'phone', pg_temp.phone(1900 + i), 'city', v_city), 2);
    insert into farmer_profiles (user_id, photo_path, city, village, address, latitude, longitude, farm_name, milk_type, cattle_count, daily_litres, submitted_at, cnic, app_managed)
    values (u, '/demo/farmers/farmer_' || (array['02','11','09'])[i] || '.jpg', v_city, (array['Sihala','Rawat','Bhara Kahu'])[i], (array['Sihala','Rawat','Bhara Kahu'])[i] || ', near the school',
            (array[33.5560, 33.4960, 33.7370])[i], (array[73.1680, 73.1960, 73.2230])[i], split_part(v_name, ' ', 2) || ' Dairy Farm',
            (array['buffalo','cow','mixed'])[i]::milk_kind, (array[8, 5, 4])[i], (array[30, 18, 12])[i],
            now() - (array[interval '5 hours', interval '1 day', interval '2 days'])[i], pg_temp.cnic(900 + i), false);
  end loop;
  if v_live is not null then
    for i in 1..2 loop
      v_name := (array['Sajid Mehmood','Abdul Qadeer'])[i];
      u := pg_temp.demo_user(lower(regexp_replace(v_name, '[^A-Za-z]+', '.', 'g')) || (950 + i) || '@apnadairy.test',
             jsonb_build_object('role', 'farmer', 'full_name', v_name, 'phone', pg_temp.phone(1950 + i), 'city', v_live_city), 6);
      update profiles set status = 'active' where id = u;
      insert into farmer_profiles (user_id, photo_path, city, village, address, latitude, longitude, farm_name, milk_type, cattle_count, daily_litres,
                                   submitted_at, verified_by, verified_at, cnic, app_managed)
      values (u, '/demo/farmers/farmer_' || (array['04','13'])[i] || '.jpg', v_live_city, (array['Shah Allah Ditta','Golra Sharif'])[i],
              (array['Shah Allah Ditta','Golra Sharif'])[i] || ', street 2', v_live_lat + 0.03 * i, v_live_lng - 0.04 * i,
              split_part(v_name, ' ', 2) || ' Dairy Farm', (array['buffalo','cow'])[i]::milk_kind, (array[9, 6])[i], (array[35, 20])[i],
              now() - interval '4 days', v_admin, now() - interval '3 days', pg_temp.cnic(950 + i), false);
      insert into farmer_requests (farmer_id, area_manager_id, note, status, created_at)
      values (u, v_live, (array['I have 9 buffaloes and can bring milk twice a day.', null])[i], 'pending', now() - (array[interval '3 hours', interval '20 hours'])[i]);
    end loop;
  end if;

  -- ---------- 3. milk listings (stock is set at the end) ----------
  create temp table demo_prod (ck int, mt milk_kind, id uuid, price numeric) on commit drop;
  for k in 1..cardinality(centers) loop
    for v_mt in select distinct ft.mt from unnest(f_type[(k - 1) * 10 + 1 : k * 10]) as ft(mt) loop
      if k = 7 then delete from products where area_manager_id = centers[k] and category = 'milk' and milk_type = v_mt; end if;
      v_rate := coalesce((select rate from market_rates where lower(city) = lower(ccity[k]) and milk_type = v_mt),
                         (select rate from market_rates where city = '*' and milk_type = v_mt),
                         case v_mt when 'buffalo' then 200 when 'cow' then 170 else 185 end);
      v_price := round(v_rate * 1.17 / 5) * 5;      -- within the 30% the platform allows over the buying price
      insert into products (area_manager_id, name, category, milk_type, unit, price, listed_l, min_order_l, delivers, description, created_at, pricing_mode)
      values (centers[k], 'Fresh ' || v_mt || ' milk', 'milk', v_mt, 'litre', v_price, 0, 1, true,
              case v_mt when 'buffalo' then 'Thick, creamy buffalo milk. Great for chai and dahi.' when 'cow' then 'Light cow milk, collected twice a day and tested on arrival.'
                        else 'Buffalo and cow milk mixed, good for everyday use.' end, now() - interval '50 days', 'manual')
      returning id into x;
      insert into demo_prod values (k, v_mt, x, v_price);
    end loop;
  end loop;

  -- ---------- 4. 30 days of milk: device reading, ai decision, offer, farmer's answer ----------
  for d in reverse 29..0 loop
    foreach v_shift in array array['morning', 'evening']::milk_shift[] loop
      for i in 1..cardinality(f_id) loop
        continue when random() < 0.06;
        continue when v_shift = 'evening' and f_base[i] < 12 and random() < 0.6;
        v_ts := pg_temp.pk(-d, case v_shift when 'morning' then time '06:10' else time '17:50' end)
                + make_interval(mins => ((i % 10) * 6 + floor(random() * 15))::int);
        continue when v_ts > now() - interval '5 minutes';
        k := f_center[i];
        v_qty := round((f_base[i] / case when v_shift = 'evening' then 2.2 else 1.8 end * (0.85 + random() * 0.3))::numeric * 2) / 2;
        v_qty := greatest(v_qty, 3);
        v_temp := round((22 + random() * 7)::numeric, 1);
        v_ph := round((6.62 + random() * 0.14)::numeric, 2);
        v_ec := round((4.5 + random() * 0.7)::numeric, 2);
        v_rnd := random();
        v_water := 0; v_wchance := round((4 + random() * 16)::numeric, 1);
        if v_rnd < 0.03 then
          v_ec := round((3.0 + random() * 0.4)::numeric, 2); v_dec := 'REJECT'; v_water := round((10 + random() * 8)::numeric, 0);
          v_wchance := round((82 + random() * 14)::numeric, 0); v_score := 80 + floor(random() * 10)::int; v_shelf := round((90 + random() * 30)::numeric, 1);
          v_reason := 'High chance of added water (' || v_wchance || '% confidence); estimated about ' || v_water || '% water (range ' || (v_water - 3) || '-' || (v_water + 3) || '%).';
        elsif v_rnd < 0.045 then
          v_ph := round((6.32 + random() * 0.06)::numeric, 2); v_dec := 'REJECT'; v_score := 28 + floor(random() * 10)::int; v_shelf := round((2 + random() * 3)::numeric, 1);
          v_reason := 'pH ' || v_ph || ' is below the safe limit (6.40) for ' || f_type[i] || ' milk - it is souring.';
        elsif v_rnd < 0.11 then
          v_ph := round((6.45 + random() * 0.06)::numeric, 2); v_dec := 'ACCEPT_PROCESS_SOON'; v_score := 55 + floor(random() * 15)::int;
          v_shelf := round((14 + random() * 14)::numeric, 1);
          v_reason := 'Freshness is declining (' || v_score || '/100); process or chill within ' || v_shelf || ' h.';
        else
          v_dec := 'ACCEPT'; v_score := 84 + floor(random() * 16)::int; v_shelf := round((95 + random() * 45)::numeric, 1);
          v_reason := 'Fresh, about ' || round(v_shelf) || ' h of shelf life at the storage temperature.';
        end if;
        v_quality := case when v_dec = 'ACCEPT' and v_score >= 92 then 'premium' when v_dec = 'ACCEPT' then 'fresh' else 'standard' end;
        v_rate := coalesce((select rate from market_rates where lower(city) = lower(ccity[k]) and milk_type = f_type[i]),
                           (select rate from market_rates where city = '*' and milk_type = f_type[i]),
                           case f_type[i] when 'buffalo' then 200 when 'cow' then 170 else 185 end);
        v_price := round(v_rate * case v_quality when 'premium' then 0.98 when 'fresh' then 0.95 else 0.92 end);
        if v_dec = 'REJECT' then
          v_status := 'rejected';
        elsif d = 0 and k = cardinality(centers) and v_live is not null and v_shift = 'morning' and (i % 10) in (8, 9) then
          v_status := 'offered';     -- waiting for the farmer to answer in the app
        elsif random() < 0.025 then
          v_status := 'rejected';    -- the farmer turned the price down
        else
          v_status := 'accepted';
        end if;

        insert into device_readings (device_serial, area_manager_id, temperature_c, ph, tds_ppm, ec_ms, ec25_ms, raw, status, reading_at, received_at,
                                     samples_total, samples_used, m1_quality, m1_freshness, m1_shelf_life_h, m1_spoilage_pct, m2_water, m2_confidence,
                                     m2_water_pct, milk_type, final_decision, final_reason, m1_decision, shelf_life_low, shelf_life_high, storage_temp_c,
                                     estimated_water_pct, water_pct_low, water_pct_high, water_decision, model_version)
        values (cdev[k], centers[k], v_temp, v_ph, round(v_ec * 640), v_ec, round(v_ec * 0.92, 2), '{}'::jsonb, 'ok', v_ts, v_ts + interval '20 seconds',
                5, 5, case v_quality when 'premium' then 'Good' when 'fresh' then 'Good' else 'Acceptable' end, v_score, v_shelf,
                case when v_dec = 'ACCEPT' then round((random() * 3)::numeric, 1) when v_dec = 'ACCEPT_PROCESS_SOON' then round((15 + random() * 15)::numeric, 1) else 60 end,
                v_water > 0, v_wchance, v_water, f_type[i], v_dec, v_reason, v_dec, round(v_shelf * 0.85, 1), round(v_shelf * 1.15, 1), s.storage_temp_c,
                v_water, greatest(v_water - 3, 0), v_water + 3, case when v_water > 0 then 'REJECT' else 'ACCEPT' end, '2026-12-06')
        returning id into v_reading;
        insert into milk_collections (area_manager_id, farmer_id, milk_type, shift, quantity_l, collected_at, temperature_c, ph, ec_ms, tds_ppm, test_source, device_serial,
                                      quality, freshness_hours, adulteration_risk, ai_price_per_l, ai_notes, price_per_l, status, decided_at,
                                      reject_reason, payment, reading_at, freshness_score, spoilage_risk, adulteration_score, suspected, receipt_no,
                                      device_reading_id, model_quality, spoilage_pct, model_source, final_decision, final_reason, shelf_life_h, water_chance, estimated_water_pct)
        values (centers[k], f_id[i], f_type[i], v_shift, v_qty, v_ts, v_temp, v_ph, v_ec, round(v_ec * 640), 'device', cdev[k],
                v_quality, least(round(v_shelf), 120)::int, (case when v_water > 0 then 'high' else 'low' end)::risk_level, v_price, array[v_reason],
                case when v_dec = 'REJECT' then null else v_price end,
                v_status, case when v_status = 'offered' then null else v_ts + make_interval(mins => (2 + floor(random() * 25))::int) end,
                case when v_dec = 'REJECT' then v_reason when v_status = 'rejected' then (array['The price is too low','I will sell to another center today','The test was wrong'])[1 + floor(random() * 3)::int] end,
                'unpaid', v_ts, v_score, (case when v_dec = 'ACCEPT' then 'low' when v_dec = 'ACCEPT_PROCESS_SOON' then 'medium' else 'high' end)::risk_level,
                case when v_water > 0 then 85 else 5 + floor(random() * 10)::int end, case when v_water > 0 then 'water' end,
                case when v_status = 'accepted' then 'AD-C-' || lpad(nextval('collection_receipt_seq')::text, 6, '0') end,
                v_reading, case v_quality when 'standard' then 'Acceptable' else 'Good' end,
                case when v_dec = 'ACCEPT' then 0 when v_dec = 'ACCEPT_PROCESS_SOON' then 20 else 60 end, 'model',
                v_dec, v_reason, v_shelf, v_wchance, v_water)
        returning id into v_coll;
        update device_readings set collection_id = v_coll where id = v_reading;
      end loop;
    end loop;
  end loop;

  -- the offers still waiting were just made, so they stay open for the demo (an offer closes 2 hours after the test)
  update device_readings r set reading_at = now() - interval '6 minutes', received_at = now() - interval '6 minutes' + interval '20 seconds'
    from milk_collections c where c.device_reading_id = r.id and c.status = 'offered';
  update milk_collections set collected_at = now() - interval '6 minutes', reading_at = now() - interval '6 minutes' where status = 'offered';

  -- ---------- 5. payments: each day's milk is paid the same evening and the farmer confirms it ----------
  -- (milk can only be sold after the farmer says the money arrived). at the live center two stay open for the demo:
  -- muhammad hanif has not confirmed yesterday's payment yet (razia, the farmer used live, starts clean), and one farmer says an older payment did not arrive.
  for i in 1..cardinality(f_id) loop
    for d in reverse 29..0 loop
      v_pt := least(pg_temp.pk(-d, '20:00'), now() - interval '20 minutes');
      select coalesce(array_agg(id), '{}'), coalesce(sum(total_amount), 0), coalesce(sum(quantity_l), 0), count(*)
        into v_ids, v_amount, v_litres, v_cnt
        from milk_collections where farmer_id = f_id[i] and status = 'accepted' and payment = 'unpaid' and collected_at < v_pt - interval '5 minutes';
      continue when v_cnt = 0;
      v_pstatus := 'confirmed';
      if f_center[i] = cardinality(centers) and v_live is not null then
        if d = 2 and i % 10 = 1 then v_pstatus := 'disputed'; end if;
        if d = 1 and (select full_name from farmers where id = f_id[i]) = 'Muhammad Hanif' then v_pstatus := 'sent'; end if;
      end if;
      insert into farmer_payouts (area_manager_id, farmer_id, amount, litres, collections, method, reference, status, receipt_no, farmer_note, created_at, answered_at, disputed_collections)
      values (centers[f_center[i]], f_id[i], v_amount, v_litres, v_cnt, f_method[i],
              case f_method[i] when 'cash' then null when 'bank' then 'IBFT' || lpad((abs(hashtext(f_id[i]::text || d))::bigint % 100000000)::text, 8, '0')
                   else lpad((abs(hashtext(f_id[i]::text || d))::bigint % 10000000000)::text, 10, '0') end,
              v_pstatus, 'AD-P-' || lpad(nextval('payout_receipt_seq')::text, 6, '0'),
              case when v_pstatus = 'disputed' then 'Only Rs 2,000 reached my account. The rest of this payment is missing.' end,
              v_pt, case when v_pstatus <> 'sent' then least(v_pt + interval '40 minutes', now() - interval '2 minutes') end,
              case when v_pstatus = 'disputed' then v_ids end)
      returning id into v_pid;
      update milk_collections set payment = 'paid', paid_at = v_pt, payout_id = v_pid where id = any(v_ids);
    end loop;
  end loop;

  -- ---------- 6. customers and riders ----------
  for i in 1..30 loop
    v_city := cu_city[i];
    v_name := case v_city when 'Islamabad' then a_isb[1 + (i - 1) % 10] when 'Rawalpindi' then a_rwp[1 + (i - 11) % 8]
                          when 'Lahore' then a_lhr[1 + (i - 19) % 6] else a_fsd[1 + (i - 25) % 6] end;
    u := pg_temp.demo_user(lower(regexp_replace(cu_name[i], '[^A-Za-z]+', '.', 'g')) || '@apnadairy.test',
           jsonb_build_object('role', 'customer', 'full_name', cu_name[i], 'phone', pg_temp.phone(3000 + i), 'city', v_city), 40 - i % 10);
    v_lat := case v_city when 'Rawalpindi' then 33.6100 when 'Lahore' then 31.5250 when 'Faisalabad' then 31.4250 else 33.6850 end + (random() - 0.5) * 0.05;
    v_lng := case v_city when 'Rawalpindi' then 73.0600 when 'Lahore' then 74.3300 when 'Faisalabad' then 73.0800 else 73.0500 end + (random() - 0.5) * 0.05;
    insert into customer_addresses (user_id, label, address, city, phone, lat, lng, is_default, created_at)
    values (u, 'Home', v_name, v_city, pg_temp.phone(3000 + i), v_lat, v_lng, true, now() - interval '30 days');
    cust := cust || u; cust_city := cust_city || v_city; cust_addr := cust_addr || v_name; cust_nm := cust_nm || cu_name[i]; cust_ph := cust_ph || pg_temp.phone(3000 + i);
  end loop;
  -- the real customer account (if there is one) orders from the live center too
  select p.id into v_real_cust from profiles p where p.role = 'customer' and p.status = 'active' and p.email not like '%@apnadairy.test' order by p.created_at limit 1;
  if v_real_cust is not null and v_live is not null then
    insert into customer_addresses (user_id, label, address, city, phone, lat, lng, is_default, created_at)
    select v_real_cust, 'Home', 'House 18, Street 7, ' || case v_live_city when 'Islamabad' then 'G-9/2' else 'Block A' end, v_live_city,
           coalesce((select phone from profiles where id = v_real_cust), '03001234567'), v_live_lat + 0.01, v_live_lng + 0.01, true, now() - interval '20 days'
     where not exists (select 1 from customer_addresses where user_id = v_real_cust);
    cust := cust || v_real_cust; cust_city := cust_city || v_live_city;
    cust_addr := cust_addr || (select address from customer_addresses where user_id = v_real_cust order by is_default desc limit 1);
    cust_nm := cust_nm || (select full_name from profiles where id = v_real_cust); cust_ph := cust_ph || coalesce((select phone from profiles where id = v_real_cust), '03001234567');
  end if;

  r_city := array[coalesce(v_live_city, 'Islamabad'), 'Islamabad', 'Islamabad', 'Rawalpindi', 'Rawalpindi', 'Lahore', 'Faisalabad', 'Islamabad', 'Rawalpindi', 'Lahore'];
  for i in 1..10 loop
    u := pg_temp.demo_user(lower(regexp_replace(r_name[i], '[^A-Za-z]+', '.', 'g')) || '.rider@apnadairy.test',
           jsonb_build_object('role', 'rider', 'full_name', r_name[i], 'phone', pg_temp.phone(5000 + i), 'city', r_city[i]),
           case when r_state[i] = 'active' then 45 else 2 end);
    update profiles set status = r_state[i]::account_status where id = u;
    update rider_profiles set city = r_city[i], vehicle_type = 'bike', vehicle_model = (array['Honda CD 70','Honda CG 125','United 70','Yamaha YBR 125','Suzuki GD 110'])[1 + i % 5],
           vehicle_plate = (array['RIK-','ICT-','LEB-','FDA-','RIL-'])[1 + i % 5] || (1200 + i * 37), cnic = pg_temp.cnic(5000 + i),
           docs_submitted_at = case when r_state[i] = 'active' then now() - interval '43 days' else now() - (array[interval '3 hours', interval '1 day', interval '2 days'])[1 + i % 3] end,
           verified_by = case when r_state[i] <> 'pending' then v_admin end,
           verified_at = case when r_state[i] = 'active' then now() - interval '42 days' when r_state[i] = 'rejected' then now() - interval '1 day' end,
           rejection_reason = case when r_state[i] = 'rejected' then 'The licence picture is not clear. Please send a clear photo of the front.' end,
           online = r_state[i] = 'active' and i <= 5,
           lat = case r_city[i] when 'Rawalpindi' then 33.6000 when 'Lahore' then 31.5200 when 'Faisalabad' then 31.4200 else 33.6900 end + (random() - 0.5) * 0.04,
           lng = case r_city[i] when 'Rawalpindi' then 73.0600 when 'Lahore' then 74.3400 when 'Faisalabad' then 73.0800 else 73.0550 end + (random() - 0.5) * 0.04,
           location_at = case when r_state[i] = 'active' then now() - make_interval(mins => i) end
     where user_id = u;
    insert into rider_documents (rider_id, doc_type, path, uploaded_at)
    select u, dt, '/demo/docs/' || dt || '.jpg', now() - interval '2 days'
      from unnest(array['cnic_front','cnic_back','licence','bike_papers_front','bike_papers_back']) dt;
    riders := riders || u;
  end loop;

  -- ---------- 7. a month of app orders (delivery by riders or pickup), reviews ----------
  for k in 1..cardinality(centers) loop
    for d in reverse 29..0 loop
      for j in 1..(3 + floor(random() * 4))::int + case when k = 7 then 2 else 0 end loop
        v_ts := pg_temp.pk(-d, '07:00') + make_interval(mins => floor(random() * 780)::int);
        continue when v_ts > now() - interval '50 minutes';
        -- a customer from this center's city (the real customer only buys from the live center)
        select g into v_cu from generate_subscripts(cust, 1) g
         where cust_city[g] = ccity[k] and (cust[g] <> coalesce(v_real_cust, gen_random_uuid()) or k = 7)
         order by random() limit 1;
        if v_cu is null then
          select g into v_cu from generate_subscripts(cust, 1) g where cust_city[g] in ('Islamabad', 'Rawalpindi') order by random() limit 1;
        end if;
        v_deliv := random() < 0.85;
        v_pay := case when random() < 0.8 then 'cod' else 'bank_transfer' end;
        v_ostat := case when random() < 0.06 then 'cancelled' else 'delivered' end;
        v_rider := null; v_fee := 0;
        if v_deliv and v_ostat = 'delivered' then
          select g into i from generate_subscripts(riders, 1) g where r_state[g] = 'active' and r_city[g] = ccity[k] order by random() limit 1;
          if i is null then select g into i from generate_subscripts(riders, 1) g where r_state[g] = 'active' order by random() limit 1; end if;
          v_rider := riders[i]; v_fee := 60 + 10 * floor(random() * 10);
        end if;
        insert into shop_orders (area_manager_id, customer_id, customer_name, customer_phone, channel, delivery_address, status, total_amount, created_at, delivered_at,
                                 delivery_type, customer_lat, customer_lng, payment_method, rider_id, delivery_fee, rider_step, picked_up_at, arrived_at, rider_rating,
                                 cancel_reason, payment_receipt_path)
        values (centers[k], cust[v_cu], cust_nm[v_cu], cust_ph[v_cu], 'app', case when v_deliv then cust_addr[v_cu] end, v_ostat, 0, v_ts,
                case when v_ostat = 'delivered' then least(v_ts + make_interval(mins => (35 + floor(random() * 30))::int), now() - interval '2 minutes') end,
                case when v_deliv then 'delivery' else 'pickup' end,
                case when v_deliv then clat[k] + (random() - 0.5) * 0.04 end, case when v_deliv then clng[k] + (random() - 0.5) * 0.04 end,
                v_pay, v_rider, v_fee, case when v_rider is not null then 'arrived' end,
                case when v_rider is not null then v_ts + interval '20 minutes' end, case when v_rider is not null then v_ts + interval '33 minutes' end,
                case when v_rider is not null and random() < 0.55 then (array[5,5,5,4,4,3])[1 + floor(random() * 6)::int] end,
                case when v_ostat = 'cancelled' then (array['Customer cancelled the order','Ordered by mistake','Shop could not deliver at that time'])[1 + floor(random() * 3)::int] end,
                case when v_pay = 'bank_transfer' then '/demo/docs/bank_transfer.jpg' end)
        returning id into v_order;
        v_total := 0;
        for v_p in select * from demo_prod where demo_prod.ck = k order by random() limit (case when random() < 0.25 then 2 else 1 end) loop
          v_qty := (array[1, 2, 2, 3, 4, 5])[1 + floor(random() * 6)::int];
          insert into shop_order_items (order_id, product_id, name, category, milk_type, unit, quantity, unit_price)
          values (v_order, v_p.id, 'Fresh ' || v_p.mt || ' milk', 'milk', v_p.mt, 'litre', v_qty, v_p.price);
          v_total := v_total + v_qty * v_p.price;
        end loop;
        update shop_orders set total_amount = v_total where id = v_order;
        if v_ostat = 'delivered' and random() < 0.28 then
          v_rating := (array[5,5,5,5,4,4,4,3])[1 + floor(random() * 8)::int];
          insert into shop_reviews (area_manager_id, customer_id, order_id, reviewer_name, rating, comment, reply, replied_at, created_at)
          values (centers[k], cust[v_cu], v_order, cust_nm[v_cu], v_rating,
                  case v_rating when 5 then v_reviews5[1 + floor(random() * 6)::int] when 4 then v_reviews4[1 + floor(random() * 4)::int] else v_reviews3[1 + floor(random() * 2)::int] end,
                  case when random() < 0.4 then v_replies[case when v_rating = 3 then 3 else 1 + floor(random() * 2)::int end] end,
                  case when random() < 0.4 then v_ts + interval '6 hours' end, v_ts + interval '3 hours');
        end if;
      end loop;
    end loop;
  end loop;
  update shop_reviews set replied_at = created_at + interval '3 hours' where reply is not null and replied_at is null;
  update shop_reviews set replied_at = null where reply is null;

  -- today at the live center (or the first center): an order waiting for a rider, one on the way, one ready for pickup
  k := cardinality(centers);
  -- the customer and rider used live (bilal ahmed, waseem akram) start with no open order, so the live order is the only one
  select g into v_cu from generate_subscripts(cust, 1) g where cust_city[g] = ccity[k] and cust_nm[g] <> 'Bilal Ahmed' order by g limit 1;
  if v_cu is null then v_cu := 1; end if;
  select x2.id, x2.price into x, v_price from demo_prod x2 where x2.ck = k order by (x2.mt = 'buffalo') desc limit 1;
  -- waiting for a rider (the shop presses Find a rider live)
  insert into shop_orders (area_manager_id, customer_id, customer_name, customer_phone, channel, delivery_address, status, total_amount, created_at,
                           delivery_type, customer_lat, customer_lng, payment_method, note)
  values (centers[k], cust[v_cu], cust_nm[v_cu], cust_ph[v_cu], 'app', cust_addr[v_cu], 'pending', 3 * v_price, now() - interval '6 minutes',
          'delivery', clat[k] + 0.012, clng[k] - 0.009, 'cod', 'Please ring the bell twice.')
  returning id into v_order;
  insert into shop_order_items (order_id, product_id, name, category, milk_type, unit, quantity, unit_price)
  select v_order, x, name, 'milk', milk_type, 'litre', 3, v_price from products where id = x;
  -- on the way with a rider, with a chat (a demo rider, not waseem)
  select g into v_cu from generate_subscripts(cust, 1) g where cust_city[g] = ccity[k] and cust_nm[g] <> 'Bilal Ahmed' and g <> v_cu order by g limit 1;
  if v_cu is null then v_cu := 1; end if;
  select g into i from generate_subscripts(riders, 1) g where r_state[g] = 'active' and r_city[g] = ccity[k] and r_name[g] <> 'Waseem Akram' order by g limit 1;
  if i is null then i := 2; end if;
  insert into shop_orders (area_manager_id, customer_id, customer_name, customer_phone, channel, delivery_address, status, total_amount, created_at,
                           delivery_type, customer_lat, customer_lng, payment_method, rider_id, delivery_fee, rider_step, picked_up_at)
  values (centers[k], cust[v_cu], cust_nm[v_cu], cust_ph[v_cu], 'app', cust_addr[v_cu], 'out_for_delivery', 2 * v_price, now() - interval '32 minutes',
          'delivery', clat[k] - 0.014, clng[k] + 0.011, 'cod', riders[i], 120, 'picked_up', now() - interval '11 minutes')
  returning id into o;
  insert into shop_order_items (order_id, product_id, name, category, milk_type, unit, quantity, unit_price)
  select o, x, name, 'milk', milk_type, 'litre', 2, v_price from products where id = x;
  insert into ride_jobs (order_id, area_manager_id, city, suggested_fare, status, created_at, assigned_at)
  values (o, centers[k], ccity[k], 110, 'assigned', now() - interval '28 minutes', now() - interval '24 minutes') returning id into y;
  insert into ride_offers (job_id, rider_id, fare, eta_min, status, created_at, updated_at)
  values (y, riders[i], 120, 9, 'accepted', now() - interval '26 minutes', now() - interval '24 minutes');
  update rider_profiles set online = true, lat = clat[k] - 0.007, lng = clng[k] + 0.005, location_at = now() - interval '1 minute' where user_id = riders[i];
  insert into chat_messages (order_id, area_manager_id, customer_id, sender_id, sender_role, body, created_at) values
    (o, centers[k], cust[v_cu], cust[v_cu], 'customer', 'Assalam o alaikum, please bring it to the back gate.', now() - interval '25 minutes'),
    (o, centers[k], cust[v_cu], cuser[k], 'shop', 'Ji zaroor. The rider has your milk now.', now() - interval '10 minutes'),
    (o, centers[k], cust[v_cu], riders[i], 'rider', 'On my way, about 8 minutes.', now() - interval '9 minutes');
  -- ready for pickup, paid by bank transfer
  v_cu := 1 + v_cu % cardinality(cust);
  if cust_nm[v_cu] = 'Bilal Ahmed' then v_cu := 1 + v_cu % cardinality(cust); end if;
  insert into shop_orders (area_manager_id, customer_id, customer_name, customer_phone, channel, status, total_amount, created_at, delivery_type, payment_method, payment_receipt_path)
  values (centers[k], cust[v_cu], cust_nm[v_cu], cust_ph[v_cu], 'app', 'preparing', 5 * v_price, now() - interval '22 minutes', 'pickup', 'bank_transfer', '/demo/docs/bank_transfer.jpg')
  returning id into v_order;
  insert into shop_order_items (order_id, product_id, name, category, milk_type, unit, quantity, unit_price)
  select v_order, x, name, 'milk', milk_type, 'litre', 5, v_price from products where id = x;
  -- customers asking the shop questions
  for j in 3..6 loop
    exit when j > cardinality(cust);
    select g into v_cu from generate_subscripts(cust, 1) g where cust_city[g] = ccity[k] order by g offset j limit 1;
    continue when v_cu is null;
    insert into chat_messages (order_id, area_manager_id, customer_id, sender_id, sender_role, body, created_at) values
      (null, centers[k], cust[v_cu], cust[v_cu], 'customer', (array['Do you have buffalo milk tomorrow morning?','Can I get 5 litres every day for a week?',
        'Is the milk boiled or fresh?','What time does the shop open on Friday?'])[j - 2], now() - make_interval(hours => j * 5)),
      (null, centers[k], cust[v_cu], cuser[k], 'shop', (array['Ji, fresh buffalo milk comes at 6:30 am. Order on the app and we will deliver.',
        'Yes, just place the order each morning, or tell us here and we will remind you.','Fresh, straight from the farmer and tested. Please boil it at home.',
        'Every day from 6 am, Friday too.'])[j - 2], now() - make_interval(hours => j * 5) + interval '20 minutes');
  end loop;

  -- ---------- 8. bulk market: businesses, drivers, requests, bids, orders ----------
  for i in 1..7 loop
    u := pg_temp.demo_user(b_email[i], jsonb_build_object('role', 'business', 'full_name', b_owner[i], 'phone', b_phone[i], 'business_name', b_name[i],
           'business_type', b_type[i], 'city', b_city[i], 'address', b_addr[i]), case when i = 7 then 1 else 55 end);
    if i < 7 then
      update profiles set status = 'active' where id = u;
      update business_profiles set verification_status = 'active', verified_by = v_admin, verified_at = now() - interval '50 days', docs_submitted_at = now() - interval '51 days'
       where user_id = u;
    end if;
    update business_profiles set photo_path = (array['/demo/business/biz_02.jpg','/demo/business/biz_01.jpg','/demo/business/biz_03.jpg',null,null,null,'/demo/business/biz_04.jpg'])[i]
     where user_id = u;
    if i = 7 then   -- the hotel waiting for approval sent its papers
      update business_profiles set docs_submitted_at = now() - interval '1 day' where user_id = u;
      insert into verification_documents (user_id, doc_type, file_path, file_name, mime_type, size_bytes, uploaded_at)
      select u, dt::document_type, '/demo/docs/' || dt || '.jpg?for=hotel', dt || '.jpg', 'image/jpeg', 45000, now() - interval '1 day'
        from unnest(array['cnic_front','cnic_back','business_registration','ntn_certificate']) dt;
    end if;
    biz := biz || (select id from business_profiles where user_id = u);
  end loop;
  select b.id into v_real_biz from business_profiles b join profiles p on p.id = b.user_id
   where p.status = 'active' and b.verification_status = 'active' and p.email not like '%@apnadairy.test' order by b.created_at limit 1;

  for k in 1..cardinality(centers) loop
    insert into seller_drivers (area_manager_id, full_name, phone, vehicle_type, vehicle_no, created_at) values
      (centers[k], (array['Shakeel Ahmed','Imtiaz Hussain','Riaz Masih','Nadeem Abbas','Sohail Akhtar','Qadeer Khan','Ameer Hamza'])[k],
       pg_temp.phone(7000 + k), 'pickup', (array['RIK-4411','ICT-8820','RLA-1207','RIS-5509','LEC-3321','FDB-7718','ICT-2290'])[k], now() - interval '40 days'),
      (centers[k], (array['Babar Ali','Gul Nawaz','Javed Masih','Tahir Mehmood','Arif Butt','Zafar Iqbal','Yasir Khan'])[k],
       pg_temp.phone(7100 + k), 'loader', (array['RIL-2204','ICT-1932','RIS-6603','RIK-7781','LES-4412','FDA-9903','ICT-6671'])[k], now() - interval '30 days');
  end loop;

  create temp table demo_bulk (no int, business int, center int, product text, mt text, qty numeric, unit text, quality text, target numeric, price numeric, day int, how text) on commit drop;
  -- business: 1 grill (isb) 2 bakery (rwp) 3 kohsar (isb) 4 nashta (lhr) 5 mithai (fsd) 6 raja (rwp); 0 = the real business; center 7 = live, 8 = ghee seller
  insert into demo_bulk values
    (1, 1, 1, 'milk', 'buffalo', 150, 'litre', 'fresh', 210, 205, -26, 'delivered'),
    (2, 2, 3, 'milk', 'cow', 120, 'litre', 'standard', 175, 172, -24, 'delivered'),
    (3, 4, 5, 'milk', 'buffalo', 160, 'litre', 'fresh', 212, 208, -22, 'delivered'),
    (4, 1, 8, 'ghee', 'buffalo', 20, 'kg', 'standard', 2450, 2350, -20, 'delivered'),
    (5, 3, 2, 'milk', 'mixed', 50, 'litre', 'standard', 195, 190, -19, 'delivered'),
    (6, 5, 6, 'milk', 'buffalo', 180, 'litre', 'fresh', 205, 202, -17, 'delivered'),
    (7, 6, 4, 'milk', 'mixed', 60, 'litre', 'standard', 192, 188, -15, 'delivered'),
    (8, 2, 7, 'milk', 'buffalo', 160, 'litre', 'fresh', 212, 209, -13, 'delivered'),
    (9, 1, 7, 'milk', 'cow', 120, 'litre', 'standard', 176, 174, -11, 'delivered'),
    (10, 3, 1, 'milk', 'buffalo', 100, 'litre', 'premium', 225, 222, -9, 'cancelled'),
    (11, 3, 7, 'milk', 'buffalo', 100, 'litre', 'premium', 225, 224, -9, 'delivered'),
    (12, 6, 8, 'butter', 'buffalo', 15, 'kg', 'standard', 1550, 1480, -8, 'delivered'),
    (13, 4, 5, 'milk', 'cow', 140, 'litre', 'standard', 176, 172, -6, 'delivered'),
    (14, 1, 2, 'milk', 'buffalo', 160, 'litre', 'premium', 230, 226, -4, 'delivered'),
    (15, 5, 6, 'milk', 'mixed', 60, 'litre', 'standard', 192, 189, -3, 'delivered'),
    (16, 0, 7, 'milk', 'buffalo', 140, 'litre', 'fresh', 212, 210, -5, 'delivered'),
    (17, 0, 7, 'milk', 'cow', 80, 'litre', 'standard', 178, 175, -6, 'delivered'),
    (18, 2, 7, 'milk', 'buffalo', 12, 'litre', 'fresh', 212, 209, 1, 'confirmed'),         -- the live center packs and sends this one (small, so today's stock covers it)
    (19, 1, 0, 'milk', 'buffalo', 40, 'litre', 'fresh', 214, null, 2, 'open_bids'),       -- bids waiting for the restaurant to choose
    (20, 0, 0, 'milk', 'buffalo', 25, 'litre', 'fresh', 214, null, 2, 'open_bids'),       -- the real business chooses live
    (21, 3, 0, 'milk', 'cow', 25, 'litre', 'standard', 178, null, 3, 'open'),             -- open for any center to bid
    (22, 6, 0, 'milk', 'mixed', 40, 'litre', 'standard', 192, null, 3, 'open'),
    (23, 2, 0, 'cheese', 'buffalo', 10, 'kg', 'standard', 1850, null, 4, 'open');

  for v_p in select * from demo_bulk order by no loop
    continue when v_p.center = 7 and v_live is null;
    x := case when v_p.business = 0 then coalesce(v_real_biz, biz[3]) else biz[v_p.business] end;
    v_city := coalesce((select city from business_profiles where id = x), 'Islamabad');
    -- written for the future first (the app only takes future dates), then moved to its real day
    insert into bulk_requirements (business_id, product, milk_type, quantity_l, unit, quality, target_price, delivery_city, delivery_address, notes,
                                   required_date, bid_deadline, status, created_at, delivery_method)
    values (x, v_p.product::product_category, v_p.mt::milk_kind, v_p.qty, v_p.unit, v_p.quality::quality_grade, v_p.target, v_city,
            (select address from business_profiles where id = x),
            (array['Delivery before 8 am please.','For the weekend rush.','Chilled van please.',null,'For our new kheer menu.',null])[1 + v_p.no % 6],
            v_today + greatest(v_p.day, 2), now() + interval '20 hours', 'open', now(), 'deliver')
    returning id into r;
    update bulk_requirements set required_date = v_today + v_p.day,
           bid_deadline = case when v_p.day > 0 then greatest(pg_temp.pk(v_p.day - 1, '18:00'), now() + interval '3 hours') else pg_temp.pk(v_p.day - 1, '18:00') end,
           created_at = pg_temp.pk(v_p.day - 3, '10:30'),
           status = case when v_p.how in ('open', 'open_bids') then 'open' else 'awarded' end::requirement_status
     where id = r;
    if v_p.how = 'open_bids' then
      -- two centers offer; the business picks
      for j in 1..2 loop
        k := case when v_live is not null and j = 1 then 7 when j = 1 then 1 else (case when v_city = 'Rawalpindi' then 3 else 2 end) end;
        insert into bids (requirement_id, area_manager_id, price_per_l, quantity_l, delivery_date, notes, status, created_at, updated_at)
        values (r, centers[k], v_p.target - 2 * j, case when j = 1 then round(v_p.qty * 0.6) else v_p.qty end, v_today + v_p.day,
                (array['Fresh morning milk, tested on dispatch.','Chilled van, can deliver by 8 am.'])[j], 'submitted', now() - make_interval(hours => 5 * j), now() - make_interval(hours => 5 * j));
      end loop;
      continue;
    end if;
    continue when v_p.how = 'open';
    c := case when v_p.center = 8 then v_ghee else centers[v_p.center] end;
    insert into bids (requirement_id, area_manager_id, price_per_l, quantity_l, delivery_date, notes, status, created_at, updated_at)
    values (r, c, v_p.price, v_p.qty, v_today + v_p.day, 'Tested milk, our own driver.', 'accepted', pg_temp.pk(v_p.day - 3, '14:00'), pg_temp.pk(v_p.day - 2, '10:00'))
    returning id into y;
    insert into bulk_orders (requirement_id, bid_id, business_id, area_manager_id, quantity_l, price_per_l, delivery_date, delivery_city, delivery_address, status, created_at)
    values (r, y, x, c, v_p.qty, v_p.price, v_today + v_p.day, v_city, (select address from business_profiles where id = x), 'confirmed', pg_temp.pk(v_p.day - 2, '10:05'))
    returning id into o;
    if v_p.how = 'delivered' then
      update bulk_orders set status = 'dispatched', dispatched_at = pg_temp.pk(v_p.day, '06:20'),
             driver_id = (select id from seller_drivers where area_manager_id = c order by created_at limit 1),
             dispatch_quality = case when v_p.product = 'milk' then jsonb_build_object('device', 'AD-IOT', 'quality', v_p.quality, 'temperature_c', 4.6, 'ph', 6.71, 'tds_ppm', 3020, 'tested_at', pg_temp.pk(v_p.day, '06:05')) end
       where id = o;
      update bulk_orders set status = 'delivered', delivered_at = pg_temp.pk(v_p.day, '07:45') where id = o;
      if v_p.product = 'milk' then insert into bulk_order_milk (order_id, milk_type, litres) values (o, v_p.mt::milk_kind, v_p.qty) on conflict do nothing; end if;
      delete from bulk_order_events where order_id = o;
      insert into bulk_order_events (order_id, step, at, by_side, driver_id) values
        (o, 'confirmed', pg_temp.pk(v_p.day - 2, '10:05'), 'business', null),
        (o, 'packed', pg_temp.pk(v_p.day, '06:05'), 'seller', null),
        (o, 'picked_up', pg_temp.pk(v_p.day, '06:20'), 'seller', (select driver_id from bulk_orders where id = o)),
        (o, 'arrived', pg_temp.pk(v_p.day, '07:38'), 'seller', (select driver_id from bulk_orders where id = o)),
        (o, 'delivered', pg_temp.pk(v_p.day, '07:45'), 'seller', (select driver_id from bulk_orders where id = o));
      if v_p.no % 4 <> 3 then
        insert into bulk_reviews (order_id, business_id, area_manager_id, rating, comment, created_at)
        values (o, x, c, case when v_p.no % 5 = 0 then 4 else 5 end,
                (array['Arrived cold and early. Malai was excellent.','Exactly what we needed for the morning bake.','Good milk, came about 20 minutes late.',
                       'Real desi ghee, customers noticed the taste.','Very good, on time.','Thick and fresh, will order again.'])[1 + v_p.no % 6], pg_temp.pk(v_p.day, '13:00'));
      end if;
    elsif v_p.how = 'cancelled' then
      update bulk_orders set status = 'cancelled', cancelled_by = 'center' where id = o;
    end if;
  end loop;

  -- ---------- 9. counter sales: each day's milk is sold, so only today's milk is in stock ----------
  -- a running balance per milk type: milk that went out in a big bulk order is made up from the next days' milk first
  for k in 1..cardinality(centers) loop
    for v_p in select * from demo_prod where demo_prod.ck = k loop
      v_walk := 0;   -- the balance
      for d in reverse 29..0 loop
        select coalesce(sum(quantity_l), 0) into v_litres from milk_collections mc
         where mc.area_manager_id = centers[k] and mc.milk_type = v_p.mt and mc.status = 'accepted' and (mc.collected_at at time zone 'Asia/Karachi')::date = v_today - d
           and exists (select 1 from farmer_payouts x where x.id = mc.payout_id and x.status = 'confirmed');
        select coalesce(sum(i2.quantity), 0) into v_qty from shop_order_items i2 join shop_orders o2 on o2.id = i2.order_id
         where o2.area_manager_id = centers[k] and i2.milk_type = v_p.mt and o2.status <> 'cancelled' and (o2.created_at at time zone 'Asia/Karachi')::date = v_today - d;
        select coalesce(sum(m.litres), 0) into v_amount from bulk_order_milk m join bulk_orders b on b.id = m.order_id
         where b.area_manager_id = centers[k] and m.milk_type = v_p.mt and b.status = 'delivered' and b.delivery_date = v_today - d;
        v_walk := v_walk + v_litres - v_qty - v_amount;
        continue when v_walk < 1;
        v_list := floor(v_walk * 2) / 2;
        if d = 0 then
          -- today: the counter has sold part of the morning milk, the rest is on the app
          -- (the live center sells less, so it still has milk for the bulk orders it packs in the demo)
          continue when now() < pg_temp.pk(0, '08:30');
          v_list := floor(v_walk * (case when centers[k] = v_live then 0.1 else 0.35 end) * 2) / 2;
          continue when v_list < 1;
        end if;
        insert into shop_orders (area_manager_id, customer_name, channel, status, total_amount, created_at, delivered_at, delivery_type, payment_method)
        values (centers[k], 'Counter sale', 'walk_in', 'delivered', v_list * v_p.price, least(pg_temp.pk(-d, '20:30'), now() - interval '15 minutes'),
                least(pg_temp.pk(-d, '20:30'), now() - interval '15 minutes'), 'pickup', 'cod')
        returning id into v_order;
        insert into shop_order_items (order_id, product_id, name, category, milk_type, unit, quantity, unit_price)
        values (v_order, v_p.id, 'Fresh ' || v_p.mt || ' milk', 'milk', v_p.mt, 'litre', v_list, v_p.price);
        v_walk := v_walk - v_list;
      end loop;
    end loop;
  end loop;

  -- ---------- 10. today's milk on the app ----------
  for v_p in select * from demo_prod loop
    v_list := floor(greatest(public.milk_sellable(centers[v_p.ck], v_p.mt), 0) * 0.9);
    if v_list > 0 then update products set listed_l = v_list where id = v_p.id; end if;
  end loop;

  -- ---------- 11. bills: device and past months paid, this month due ----------
  delete from center_invoices where area_manager_id = any(centers || v_ghee);
  for k in 1..cardinality(centers) + 1 loop
    c := case when k > cardinality(centers) then v_ghee else centers[k] end;
    if c <> v_ghee then
      insert into center_invoices (area_manager_id, kind, description, device_fee, amount, status, issued_at, due_date, paid_at, payment_method, payment_ref)
      values (c, 'device', 'ApnaDairy IoT milk tester (one-time)', s.device_price, s.device_price, 'paid', now() - interval '55 days',
              (now() - interval '48 days')::date, now() - interval '53 days', 'jazzcash', 'JC' || lpad((10000000 + k * 7331)::text, 8, '0'));
    end if;
    for j in 1..2 loop
      insert into center_invoices (area_manager_id, kind, period_month, description, subscription_fee, tier, discount_pct, amount, status, issued_at, due_date, paid_at, payment_method, payment_ref)
      values (c, 'monthly', (date_trunc('month', v_today) - make_interval(months => j))::date,
              'Monthly fee, ' || to_char(date_trunc('month', v_today) - make_interval(months => j), 'FMMonth YYYY'), s.monthly_fee, 'Standard', 0, s.monthly_fee, 'paid',
              date_trunc('month', v_today) - make_interval(months => j - 1) + interval '9 hours',
              (date_trunc('month', v_today) - make_interval(months => j - 1))::date + s.payment_days,
              date_trunc('month', v_today) - make_interval(months => j - 1) + interval '2 days', (array['jazzcash','easypaisa'])[j], 'TX' || lpad((20000000 + k * 991 + j)::text, 8, '0'));
    end loop;
    insert into center_invoices (area_manager_id, kind, period_month, description, subscription_fee, tier, discount_pct, amount, status, issued_at, due_date)
    values (c, 'monthly', date_trunc('month', v_today)::date, 'Monthly fee, ' || to_char(v_today, 'FMMonth YYYY'), s.monthly_fee, 'Standard', 0, s.monthly_fee, 'due',
            date_trunc('month', v_today) + interval '9 hours', greatest((date_trunc('month', v_today))::date + s.payment_days, v_today + 5));
  end loop;

  -- ---------- 12. farmers rate their centers ----------
  for i in 1..cardinality(f_id) loop
    continue when random() < 0.4;
    insert into center_reviews (area_manager_id, farmer_id, rating, comment, created_at, updated_at)
    values (centers[f_center[i]], f_user[i], case when random() < 0.7 then 5 else 4 end, v_center_rev[1 + floor(random() * 6)::int], now() - make_interval(days => 3 + i % 20), now() - make_interval(days => 3 + i % 20))
    on conflict do nothing;
  end loop;

  -- ---------- 13. support ----------
  -- a farmer's payment question, answered and rated
  insert into support_tickets (opened_by, topic, subject, center_id, status, created_at, updated_at, resolved_at, resolved_by, rating, rated_at)
  values (f_user[1], 'payment', 'Last week''s payment came late', centers[1], 'resolved', pg_temp.pk(-12, '09:10'), pg_temp.pk(-11, '17:00'), pg_temp.pk(-11, '17:00'), f_user[1], 5, pg_temp.pk(-11, '17:05'))
  returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at) values
    (t, f_user[1], 'user', 'My payment for last week has not come yet. Usually it comes on Monday.', pg_temp.pk(-12, '09:10')),
    (t, v_admin, 'admin', 'We asked the center. They had a bank holiday; the payment was sent today. Please confirm it in the app when it arrives.', pg_temp.pk(-12, '13:40')),
    (t, f_user[1], 'user', 'Payment received, thank you.', pg_temp.pk(-11, '17:00'));
  -- a customer's complaint about an order, answered by the shop
  select id into o from shop_orders where area_manager_id = centers[3] and channel = 'app' and status = 'delivered' order by created_at desc limit 1;
  select customer_id into u from shop_orders where id = o;
  insert into support_tickets (opened_by, topic, subject, shop_order_id, center_id, status, created_at, updated_at, resolved_at, resolved_by, rating, rated_at)
  values (u, 'order', 'Rider came 40 minutes late', o, centers[3], 'resolved', now() - interval '3 days', now() - interval '2 days', now() - interval '2 days', u, 4, now() - interval '2 days')
  returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at) values
    (t, u, 'user', 'The milk came 40 minutes after the time shown in the app.', now() - interval '3 days'),
    (t, cuser[3], 'seller', 'Sorry about this. It was raining and the rider took a longer road. We have added a second rider in the morning.', now() - interval '3 days' + interval '1 hour'),
    (t, u, 'user', 'Okay, today it came on time. Thanks.', now() - interval '2 days');
  -- open: a customer complaint for the live center to answer
  k := cardinality(centers);
  select id into o from shop_orders where area_manager_id = centers[k] and channel = 'app' and status = 'delivered' and customer_id is not null order by created_at desc limit 1;
  select customer_id into u from shop_orders where id = o;
  insert into support_tickets (opened_by, topic, subject, shop_order_id, center_id, status, created_at, updated_at)
  values (u, 'quality', 'Milk smelled sour', o, centers[k], 'open', now() - interval '2 hours', now() - interval '2 hours') returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at)
  values (t, u, 'user', 'The milk I got this morning smelled a little sour after boiling. Can you check?', now() - interval '2 hours');
  -- open: a farmer asking the admin
  insert into support_tickets (opened_by, topic, subject, status, created_at, updated_at)
  values (f_user[cardinality(f_user)], 'app', 'How do I change my bank account?', 'open', now() - interval '5 hours', now() - interval '5 hours') returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at)
  values (t, f_user[cardinality(f_user)], 'user', 'I opened a new JazzCash account. Where do I change it so my payments go there?', now() - interval '5 hours');
  -- a business: late delivery, resolved; and an open question
  insert into support_tickets (opened_by, topic, subject, center_id, status, created_at, updated_at, resolved_at, resolved_by)
  values ((select user_id from business_profiles where id = biz[2]), 'order', 'Milk came an hour late', centers[3], 'resolved', pg_temp.pk(-24, '09:30'), pg_temp.pk(-23, '11:00'), pg_temp.pk(-23, '11:00'), (select user_id from business_profiles where id = biz[2]))
  returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at) values
    (t, (select user_id from business_profiles where id = biz[2]), 'user', 'Our 150 L was due at 7 am and came at 8. We had to delay the morning bake.', pg_temp.pk(-24, '09:30')),
    (t, cuser[3], 'seller', 'Very sorry. The van had a flat tyre on Murree Road. A second van is ready now.', pg_temp.pk(-24, '10:15')),
    (t, v_admin, 'admin', 'Thanks both. We have noted this on the center''s record.', pg_temp.pk(-24, '15:40'));
  insert into support_tickets (opened_by, topic, subject, status, created_at, updated_at)
  values ((select user_id from business_profiles where id = biz[1]), 'other', 'Can we set up a weekly order?', 'open', now() - interval '1 day', now() - interval '1 day') returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at)
  values (t, (select user_id from business_profiles where id = biz[1]), 'user', 'We need about 200 L of buffalo milk every Friday. Can we post it once instead of every week?', now() - interval '1 day');
  -- a center's billing question, answered
  insert into support_tickets (opened_by, topic, subject, status, created_at, updated_at)
  values (cuser[4], 'billing', 'Device bill paid by JazzCash', 'answered', now() - interval '50 days', now() - interval '50 days' + interval '3 hours') returning id into t;
  insert into support_messages (ticket_id, author_id, side, body, created_at) values
    (t, cuser[4], 'user', 'I paid the device bill by JazzCash and entered the transaction ID. How long until the device works?', now() - interval '50 days'),
    (t, v_admin, 'admin', 'Payment received and confirmed. Your device is active now. Run a test from Record milk.', now() - interval '50 days' + interval '3 hours');

  -- ---------- 13b. papers: every approved demo shop and business sent its papers when it joined ----------
  -- (sample pictures on the website), so the admin can open them, and suspend and reactivate an account live
  insert into verification_documents (user_id, doc_type, file_path, file_name, mime_type, size_bytes, uploaded_at)
  select a.user_id, dt::document_type,
         case dt when 'shop_photo' then coalesce((select sp.path from shop_photos sp where sp.area_manager_id = a.id order by sp.sort limit 1), '/demo/shops/shop_01.jpg')
                 else '/demo/docs/' || dt || '.jpg' end || '?for=' || a.user_id,
         dt || '.jpg', 'image/jpeg', 45000, a.created_at + interval '2 hours'
    from area_managers a join profiles p on p.id = a.user_id
   cross join unnest(public.required_doc_types(p.role)) dt
   where p.email like '%@apnadairy.test' and not exists (select 1 from verification_documents v where v.user_id = a.user_id);
  insert into verification_documents (user_id, doc_type, file_path, file_name, mime_type, size_bytes, uploaded_at)
  select b.user_id, dt::document_type, '/demo/docs/' || dt || '.jpg?for=' || b.user_id, dt || '.jpg', 'image/jpeg', 45000, b.created_at + interval '2 hours'
    from business_profiles b join profiles p on p.id = b.user_id
   cross join unnest(public.required_doc_types(p.role)) dt
   where p.email like '%@apnadairy.test' and not exists (select 1 from verification_documents v where v.user_id = b.user_id);
  update area_managers set docs_submitted_at = created_at + interval '2 hours' where docs_submitted_at is null;
  update business_profiles set docs_submitted_at = created_at + interval '2 hours' where docs_submitted_at is null;

  -- ---------- 14. alerts: drop the ones made while loading, add recent ones ----------
  delete from notifications where created_at = now();
  if v_live is not null then
    insert into notifications (user_id, kind, title, body, link, email, created_at, read_at) values
      (v_live_user, 'order', 'New app order', 'A customer ordered 3 L of milk for delivery. Find a rider.', '/manager/orders', false, now() - interval '6 minutes', null),
      (v_live_user, 'order', 'Rider picked up the order', 'The rider is on the way to the customer.', '/manager/orders', false, now() - interval '11 minutes', null),
      (v_live_user, 'farmer', 'Sajid Mehmood wants to sell milk to you', 'Open Farmers to accept or decline.', '/manager/farmers?tab=requests', false, now() - interval '3 hours', null),
      (v_live_user, 'support', 'New complaint: Milk smelled sour', 'A customer wrote about an order.', '/manager/support', false, now() - interval '2 hours', null),
      (v_live_user, 'payment', 'A farmer says a payment did not arrive', 'ApnaDairy will check the proof.', '/manager/farmers', false, now() - interval '2 days' + interval '4 hours', now() - interval '1 day'),
      (v_live_user, 'bulk', 'New bulk request in your city', 'A business needs milk in 2 days. Send a bid.', '/manager/bulk-requests', false, now() - interval '5 hours', null),
      (v_live_user, 'bulk', 'Your bid was accepted', 'Pack and send the order on its delivery day.', '/manager/bulk-orders', false, now() - interval '1 day', now() - interval '20 hours'),
      (v_live_user, 'review', 'New 5-star review', 'A customer rated your shop.', '/manager/shop', false, now() - interval '1 day', now() - interval '22 hours'),
      (v_live_user, 'farmer', 'A farmer accepted your offer', 'Pay the farmer. The milk can be sold once they confirm the money arrived.', '/manager/collection', false, now() - interval '4 hours', now() - interval '3 hours');
  end if;
  insert into notifications (user_id, kind, title, body, link, email, created_at, read_at) values
    (v_admin, 'approval', 'New farmer application: Muhammad Irfan', 'Check the photo and identity card.', '/admin/approvals?tab=farmer', false, now() - interval '5 hours', null),
    (v_admin, 'approval', 'New farmer application: Ghulam Haider', 'Check the photo and identity card.', '/admin/approvals?tab=farmer', false, now() - interval '1 day', null),
    (v_admin, 'approval', 'New rider application', 'Check the rider''s papers.', '/admin/approvals?tab=rider', false, now() - interval '3 hours', null),
    (v_admin, 'approval', 'New milk center: Khyber Milk & Dahi Shop', 'A center in Abbottabad is waiting for approval.', '/admin/approvals', false, now() - interval '20 hours', null),
    (v_admin, 'approval', 'New business: Islamabad Hotel', 'Waiting for approval.', '/admin/approvals', false, now() - interval '1 day', null),
    (v_admin, 'support', 'New question: How do I change my bank account?', 'From a farmer in the app.', '/admin/complaints', false, now() - interval '5 hours', null),
    (v_admin, 'billing', 'Monthly bills sent', 'Centers have 7 days to pay.', '/admin/billing', false, now() - interval '10 days', now() - interval '9 days');
  -- payments waiting for the farmer's answer
  insert into notifications (user_id, kind, title, body, link, email, created_at, read_at)
  select f.profile_id, 'payment', cn.center_name || ' sent you Rs ' || to_char(x.amount, 'FM999,999'),
         'Did the money reach you? Answer yes or no in the app.', '/payments', false, x.created_at + interval '1 minute', null
    from farmer_payouts x join farmers f on f.id = x.farmer_id join area_managers cn on cn.id = x.area_manager_id
   where x.status = 'sent' and f.profile_id is not null;
  -- each farmer's latest offer, each customer's latest order
  insert into notifications (user_id, kind, title, body, link, email, created_at, read_at)
  select f.profile_id, 'offer', cn.center_name || ' offers Rs ' || to_char(m.total_amount, 'FM999,999') || ' for ' || m.quantity_l || ' L',
         'Open the offer to accept or decline.', '/milk', false, m.collected_at + interval '1 minute', case when m.status = 'offered' then null else m.decided_at end
    from (select distinct on (farmer_id) * from milk_collections where total_amount is not null order by farmer_id, collected_at desc) m
    join farmers f on f.id = m.farmer_id join area_managers cn on cn.id = m.area_manager_id
   where f.profile_id is not null;
  insert into notifications (user_id, kind, title, body, link, email, created_at, read_at)
  select so.customer_id, 'order', case so.status when 'delivered' then 'Your order was delivered' when 'out_for_delivery' then 'Your milk is on the way'
                                                 when 'cancelled' then 'Your order was cancelled' else 'Order received' end,
         cn.center_name, '/orders', false, coalesce(so.delivered_at, so.created_at), case when so.status = 'delivered' then so.delivered_at + interval '10 minutes' end
    from (select distinct on (customer_id) * from shop_orders where customer_id is not null order by customer_id, created_at desc) so
    join area_managers cn on cn.id = so.area_manager_id;

  perform set_config('demo.hash', '', false);
  raise notice 'demo data ready: % centers, % farmers, % customers, % riders, % businesses', cardinality(centers), cardinality(f_id), cardinality(cust), cardinality(riders), cardinality(biz);
end $$;

select set_config('demo.password', '', false);

-- what was made
select p.role, p.status, count(*) as accounts from profiles p where p.email like '%@apnadairy.test' group by 1, 2 order by 1, 2;
select (select count(*) from milk_collections) as milk_tests, (select count(*) from farmer_payouts) as payments,
       (select count(*) from shop_orders where channel = 'app') as app_orders, (select count(*) from shop_reviews) as reviews,
       (select count(*) from bulk_orders) as bulk_orders, (select count(*) from support_tickets) as tickets;
select p.email, p.full_name, coalesce(a.center_name, b.business_name) as name, p.role, p.status
  from profiles p left join area_managers a on a.user_id = p.id left join business_profiles b on b.user_id = p.id
 where p.email like '%@apnadairy.test' and p.role in ('area_manager', 'business', 'rider') order by p.role, p.email;
