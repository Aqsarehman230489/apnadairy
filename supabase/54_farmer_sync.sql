-- 54: when a farmer changes their details in the app (name, phone, village, milk, animals),
-- the copy their milk center keeps (public.farmers) follows, so the website shows the same.
-- safe to run more than once.

create or replace function public.sync_farmer_rows() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('apnadairy.farmer_link', 'on', true);
  begin
    if tg_table_name = 'farmer_profiles' then
      update farmers f
         set village = coalesce(nullif(trim(coalesce(new.village, new.city)), ''), f.village),
             milk_type = coalesce(new.milk_type, f.milk_type),
             cattle_count = coalesce(new.cattle_count, f.cattle_count)
       where f.profile_id = new.user_id;
    else
      update farmers f
         set full_name = coalesce(nullif(trim(new.full_name), ''), f.full_name),
             phone = coalesce(nullif(trim(new.phone), ''), f.phone)
       where f.profile_id = new.id;
    end if;
  exception when others then
    null;  -- the center's copy keeps the old value (e.g. the new phone is taken at that center); the farmer's own change still saves
  end;
  perform set_config('apnadairy.farmer_link', 'off', true);
  return null;
end $$;
revoke all on function public.sync_farmer_rows() from public, anon, authenticated;

drop trigger if exists farmer_profiles_sync_center on public.farmer_profiles;
create trigger farmer_profiles_sync_center
  after update of village, city, milk_type, cattle_count on public.farmer_profiles
  for each row
  when (old.village is distinct from new.village or old.city is distinct from new.city
        or old.milk_type is distinct from new.milk_type or old.cattle_count is distinct from new.cattle_count)
  execute function public.sync_farmer_rows();

drop trigger if exists profiles_sync_center_farmer on public.profiles;
create trigger profiles_sync_center_farmer
  after update of full_name, phone on public.profiles
  for each row
  when (new.role = 'farmer' and (old.full_name is distinct from new.full_name or old.phone is distinct from new.phone))
  execute function public.sync_farmer_rows();

-- one time: bring the copies that are already out of date in line
do $$
declare r record;
begin
  perform set_config('apnadairy.farmer_link', 'on', true);
  for r in
    select f.id, p.full_name, p.phone, coalesce(fp.village, fp.city) as village, fp.milk_type, fp.cattle_count
      from farmers f join profiles p on p.id = f.profile_id
      left join farmer_profiles fp on fp.user_id = f.profile_id
  loop
    begin
      update farmers set full_name = coalesce(nullif(trim(r.full_name), ''), full_name),
             phone = coalesce(nullif(trim(r.phone), ''), phone),
             village = coalesce(nullif(trim(r.village), ''), village),
             milk_type = coalesce(r.milk_type, milk_type),
             cattle_count = coalesce(r.cattle_count, cattle_count)
       where id = r.id;
    exception when others then
      null;
    end;
  end loop;
  perform set_config('apnadairy.farmer_link', 'off', true);
end $$;
