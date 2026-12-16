-- clean start before the demo: keeps only the real accounts listed below, removes every other account
-- (test accounts, old demo accounts, the drawn-picture farmers from the seeds) and clears all activity
-- (milk, orders, payments, bids, bills, chats, tickets, notifications) so demo/demo_full.sql starts from nothing.
-- cannot be undone. run it once, then run demo/demo_full.sql.
--
-- kept: only the main admin on the next line (and platform settings, market rates, iot devices).
-- every other account goes, other admins and the real gmail accounts too, so those gmails are free to sign up again
-- during the demo. invite your team's admins again afterwards from Admins.

select set_config('cleanup.keep', 'admin@apnadairy.com', false);

-- addresses with no inbox (the main admin and the demo accounts) never get emails; they still get bell alerts
create or replace function public.notifications_no_inbox() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email and exists (select 1 from profiles p where p.id = new.user_id
                            and (lower(p.email) like '%@apnadairy.com' or lower(p.email) like '%.test')) then
    new.email := false;
  end if;
  return new;
end $$;
revoke all on function public.notifications_no_inbox() from public, anon, authenticated;
drop trigger if exists notifications_no_inbox on public.notifications;
create trigger notifications_no_inbox before insert on public.notifications
  for each row execute function public.notifications_no_inbox();

do $$
declare
  v_keep text[] := (select array_agg(lower(trim(x))) from unnest(string_to_array(current_setting('cleanup.keep'), ',')) x where trim(x) <> '');
  v_found text[];
  v_gone integer;
begin
  select array_agg(lower(u.email)) into v_found from auth.users u where lower(u.email) = any(v_keep);
  if not exists (select 1 from auth.users u join public.profiles p on p.id = u.id
                  where lower(u.email) = any(v_keep) and p.role = 'super_admin' and p.status = 'active') then
    raise exception 'none of the kept emails is an active super admin, so nothing was removed. check the list: %', array_to_string(v_keep, ', ');
  end if;

  -- 1. all activity, for everyone
  truncate table
    public.bulk_order_events, public.bulk_order_milk, public.bulk_order_batches, public.delivery_links, public.bulk_reviews,
    public.bulk_orders, public.bids, public.bulk_requirements, public.seller_drivers,
    public.delivery_codes, public.shop_order_items, public.shop_reviews, public.ride_offers, public.ride_jobs,
    public.chat_messages, public.cart_items, public.shop_orders, public.customer_addresses,
    public.milk_retests, public.milk_usage, public.usage_audit, public.collection_audit, public.farmer_payouts,
    public.model1_predictions, public.model2_predictions, public.device_samples, public.reading_sessions,
    public.device_readings, public.milk_collections, public.center_reviews, public.farmer_requests, public.farmers,
    public.support_messages, public.support_tickets, public.support_bot_usage, public.notifications,
    public.billing_notices, public.center_invoices, public.products, public.shop_photos
  cascade;

  -- 2. every account that is not kept (their profile, center, business, rider or farmer details go with it)
  create temp table gone on commit drop as
    select u.id from auth.users u where lower(coalesce(u.email, '')) <> all(v_keep);
  select count(*) into v_gone from gone;
  update public.admin_invites set invited_by = null where invited_by in (select id from gone);
  update public.area_managers set verified_by = null where verified_by in (select id from gone);
  update public.business_profiles set verified_by = null where verified_by in (select id from gone);
  update public.farmer_profiles set verified_by = null where verified_by in (select id from gone);
  update public.rider_profiles set verified_by = null where verified_by in (select id from gone);
  update public.iot_devices set area_manager_id = null
   where area_manager_id in (select a.id from public.area_managers a where a.user_id in (select id from gone));
  delete from auth.users where id in (select id from gone);

  raise notice 'removed % accounts and all activity. kept: %', v_gone, array_to_string(v_found, ', ');
  if cardinality(coalesce(v_found, '{}')) < cardinality(v_keep) then
    raise notice 'not found (check the spelling): %', array_to_string(array(select x from unnest(v_keep) x where x <> all(coalesce(v_found, '{}'))), ', ');
  end if;
end $$;

-- what is left
select u.email, p.role, p.status from auth.users u join public.profiles p on p.id = u.id order by p.role, u.email;
