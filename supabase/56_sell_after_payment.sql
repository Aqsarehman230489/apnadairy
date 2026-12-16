-- apnadairy 56: milk can be sold only after the farmer is paid and says "yes, i got it"
-- the flow: the shop tests the milk and sends an offer, the farmer accepts it in the app, the shop pays,
-- the farmer confirms the money arrived, and only then does that milk count as stock the shop can sell
-- (app listings, bulk orders, counter sales). a farmer without the app (no account) cannot confirm, so for them
-- the shop's payment is enough. a disputed payment counts again once the admin settles it as paid.
-- run this in the supabase sql editor once.

-- is the milk on this payment ready to sell?
create or replace function public.milk_payment_done(p_payout uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from farmer_payouts x join farmers f on f.id = x.farmer_id
     where x.id = p_payout
       and (x.status = 'confirmed' or x.settled_outcome = 'paid' or (x.status = 'sent' and f.profile_id is null)));
$$;
revoke all on function public.milk_payment_done(uuid) from public, anon;
grant execute on function public.milk_payment_done(uuid) to authenticated;

create or replace function public.milk_in_stock(p_center uuid, p_type milk_kind)
returns numeric
language sql stable security definer set search_path = public
as $$
  select
    coalesce((select sum(quantity_l) from milk_collections
               where area_manager_id = p_center and milk_type = p_type and status = 'accepted'
                 and public.milk_payment_done(payout_id)), 0)
  - coalesce((select sum(i.quantity) from shop_order_items i join shop_orders o on o.id = i.order_id
              where o.area_manager_id = p_center and i.category = 'milk' and i.milk_type = p_type and o.status <> 'cancelled'), 0)
  - coalesce((select sum(x.litres) from bulk_order_milk x join bulk_orders b on b.id = x.order_id
              where b.area_manager_id = p_center and x.milk_type = p_type and b.status in ('dispatched', 'delivered')), 0)
  - coalesce((select sum(litres) from milk_usage where area_manager_id = p_center and milk_type = p_type), 0);
$$;

create or replace function public.milk_shelf(p_center uuid, p_type milk_kind)
returns table(in_stock numeric, expired_l numeric, sellable_l numeric, fresh_hours numeric, oldest_hours numeric)
language sql stable security definer set search_path = public
as $$
  with stock as (select greatest(public.milk_in_stock(p_center, p_type), 0) as left_l),
  b as (
    select m.quantity_l, m.freshness_hours, coalesce(m.reading_at, m.collected_at) as t,
           coalesce(sum(m.quantity_l) over (order by m.collected_at desc, m.id rows between unbounded preceding and 1 preceding), 0) as before_l
    from milk_collections m
    where m.area_manager_id = p_center and m.milk_type = p_type and m.status = 'accepted' and m.collected_at > now() - interval '10 days'
      and public.milk_payment_done(m.payout_id)
  ),
  shelf as (
    select least(b.quantity_l, greatest(stock.left_l - b.before_l, 0)) as l,
           greatest(public.shelf_hours(b.freshness_hours) - extract(epoch from now() - b.t) / 3600, 0) as h,
           extract(epoch from now() - b.t) / 3600 as age
    from b, stock
  ),
  agg as (
    select coalesce(sum(l) filter (where h > 0), 0) as fresh_l,
           round(sum(l * h) filter (where h > 0) / nullif(sum(l) filter (where h > 0), 0), 1) as fresh_h,
           round(max(age) filter (where l > 0 and h > 0), 1) as oldest
    from shelf
  )
  select stock.left_l, stock.left_l - least(agg.fresh_l, stock.left_l), least(agg.fresh_l, stock.left_l), agg.fresh_h, agg.oldest
  from stock, agg;
$$;

create or replace view public.milk_stock with (security_invoker = true) as
with types as (select unnest(enum_range(null::milk_kind)) as milk_type),
centers as (select public.my_milk_center_id() as area_manager_id)
select c.area_manager_id, t.milk_type,
  coalesce((select sum(m.quantity_l) from public.milk_collections m
             where m.area_manager_id = c.area_manager_id and m.milk_type = t.milk_type and m.status = 'accepted'
               and public.milk_payment_done(m.payout_id)), 0) as bought_l,
  coalesce((select sum(i.quantity) from public.shop_order_items i join public.shop_orders o on o.id = i.order_id
             where o.area_manager_id = c.area_manager_id and i.category = 'milk' and i.milk_type = t.milk_type and o.status <> 'cancelled'), 0) as sold_l,
  coalesce((select sum(x.litres) from public.bulk_order_milk x join public.bulk_orders b on b.id = x.order_id
             where b.area_manager_id = c.area_manager_id and x.milk_type = t.milk_type and b.status in ('dispatched', 'delivered')), 0) as bulk_l,
  coalesce((select sum(u.litres) from public.milk_usage u
             where u.area_manager_id = c.area_manager_id and u.milk_type = t.milk_type), 0) as used_l
from centers c cross join types t
where c.area_manager_id is not null;

-- milk the shop bought but cannot sell yet: not paid, or paid and waiting for the farmer's "yes"
create or replace function public.my_milk_waiting_payment()
returns table(farmer_id uuid, farmer_name text, milk_type milk_kind, litres numeric, amount numeric, state text, since timestamptz)
language sql stable security definer set search_path = public
as $$
  select f.id, f.full_name, m.milk_type, sum(m.quantity_l), sum(m.total_amount),
         case when m.payout_id is null then 'unpaid' when x.status = 'disputed' then 'disputed' else 'waiting_farmer' end,
         min(m.collected_at)
    from milk_collections m join farmers f on f.id = m.farmer_id
    left join farmer_payouts x on x.id = m.payout_id
   where m.area_manager_id = public.my_milk_center_id() and m.status = 'accepted'
     and m.collected_at > now() - interval '2 days' and not public.milk_payment_done(m.payout_id)
   group by f.id, f.full_name, m.milk_type, 6
   order by min(m.collected_at);
$$;
revoke all on function public.my_milk_waiting_payment() from public, anon;
grant execute on function public.my_milk_waiting_payment() to authenticated;

-- the alerts say what happens next: after an accepted offer, pay; after the farmer confirms, the milk can be sold
create or replace function public.farmer_offer_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_profile uuid; v_owner uuid; v_center text; v_farmer text;
begin
  select f.profile_id, f.full_name into v_profile, v_farmer from farmers f where f.id = new.farmer_id;
  select user_id, center_name into v_owner, v_center from area_managers where id = new.area_manager_id;
  if tg_op = 'INSERT' then
    if new.status = 'offered' and v_profile is not null then
      perform public.notify(v_profile, 'milk_offer', v_center || ' offers Rs ' || public.fmt_qty(new.price_per_l) || ' per litre',
              public.fmt_qty(new.quantity_l) || ' L, Rs ' || round(coalesce(new.total_amount, 0)) || ' in all. Accept or refuse in the app within 2 hours.', null, false);
    end if;
  elsif new.status is distinct from old.status and old.status = 'offered' and new.status in ('accepted', 'rejected') then
    if v_profile is not null and auth.uid() = v_profile then
      perform public.notify(v_owner, 'farmer_answer', v_farmer || case when new.status = 'accepted' then ' accepted your offer' else ' refused your offer' end,
              public.fmt_qty(new.quantity_l) || ' L at Rs ' || public.fmt_qty(new.price_per_l) || '.' ||
              case when new.status = 'rejected' then ' ' || coalesce(new.reject_reason, '')
                   else ' Pay the farmer now: the milk can be sold once they confirm the money arrived.' end,
              case when new.status = 'accepted' then '/manager/farmers/' || new.farmer_id else '/manager/collection' end, false);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.farmer_payout_alerts()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_profile uuid; v_owner uuid; v_center text; v_farmer text;
begin
  if coalesce(new.is_sample, false) then return new; end if;
  select f.profile_id, f.full_name into v_profile, v_farmer from farmers f where f.id = new.farmer_id;
  select user_id, center_name into v_owner, v_center from area_managers where id = new.area_manager_id;
  if tg_op = 'INSERT' and new.status = 'sent' and v_profile is not null then
    perform public.notify(v_profile, 'payment_sent', v_center || ' sent you Rs ' || round(new.amount),
            'Confirm in the app when the money reaches you, or say if it did not.', null, true);
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('confirmed', 'disputed') and auth.uid() = v_profile then
    perform public.notify(v_owner, 'payment_answer', v_farmer || case when new.status = 'confirmed' then ' confirmed your payment' else ' says the payment did not arrive' end,
            'Rs ' || round(new.amount) || case when new.farmer_note is not null then '. ' || new.farmer_note else '' end || '.'
            || case when new.status = 'confirmed' then ' The milk is in your stock now and can be sold.' else '' end,
            case when new.status = 'confirmed' then '/manager/shop' else '/manager/farmers/' || new.farmer_id end, new.status = 'disputed');
  end if;
  return new;
end;
$$;
