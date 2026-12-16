-- apnadairy 55: watered milk is bought at a lower price up to about 40-45% added water
-- the team's ai (model 2) holds or rejects milk with added water. the shop now still buys it while the water could be
-- 40% or less (the low end of the ai's water range, which is about +-5% wide), paying only for the milk part
-- (40% water: 60% of the price). so 40% water is always bought, 50% water is always rejected, 45% can go either way.
-- sour, spoiled or unsafe milk (model 1) is never bought. run this in the supabase sql editor once.

create or replace function public.ai_price(p_milk_type milk_kind, p_ai jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s        public.platform_settings;
  m1       jsonb := coalesce(p_ai->'model1', '{}');
  m2       jsonb := coalesce(p_ai->'model2', '{}');
  v_final  text := p_ai->>'final_decision';
  v_accept boolean;
  v_grade  quality_grade;
  v_rate   numeric;
  v_market numeric;
  v_shelf  numeric := (m1->>'remaining_shelf_life_hours')::numeric;
  v_risk   numeric := (m1->>'spoilage_risk_12h')::numeric;
  v_water  numeric := (m2->>'water_confidence')::numeric;
  v_wdec   text := coalesce(m2->>'water_decision', 'OK');
  v_est    numeric := (m2->>'estimated_water_pct')::numeric;
  v_low    numeric := coalesce((m2->>'water_pct_low')::numeric, (m2->>'estimated_water_pct')::numeric);
  v_reason text := p_ai->>'final_reason';
  v_m1ok   boolean;
  v_watered boolean := false;
  c_max_water constant numeric := 40;   -- bought while the water could be this much or less (low end of the ai's range)
begin
  if v_final is null or v_final not in ('ACCEPT', 'ACCEPT_PROCESS_SOON', 'HOLD', 'RETEST', 'REJECT') then
    raise exception 'the AI answer is missing. test again';
  end if;
  -- watered milk: the ai holds or rejects milk with added water. it is still bought while the water could be 40% or
  -- less, at a lower price (the farmer is paid for the milk part only); with more water it is rejected.
  -- milk the freshness model rejects (sour, spoiled, unsafe) is never bought.
  v_m1ok := (m1->>'decision') in ('ACCEPT', 'ACCEPT_PROCESS_SOON')
            or ((m1->>'decision') = 'HOLD' and coalesce(m1->'checks', '[]'::jsonb) <@ '["EC_TOO_LOW_FOR_MILK"]'::jsonb);
  if v_final in ('HOLD', 'REJECT') and v_m1ok and v_est is not null
     and (v_wdec <> 'OK' or coalesce(m1->'checks', '[]'::jsonb) ? 'EC_TOO_LOW_FOR_MILK') then
    if v_low <= c_max_water then
      v_watered := true;
      v_final := 'ACCEPT';
      v_reason := 'Water added: about ' || round(v_est) || '%. Bought at a lower price: paid for the milk part only ('
                  || (100 - round(v_est)) || '% of the normal price).';
    else
      v_final := 'REJECT';
      v_reason := 'Too much water: about ' || round(v_est) || '%. Milk with more than about 40-45% water cannot be bought.';
    end if;
  end if;

  select * into s from platform_settings;
  v_rate := public.market_rate_for(public.my_milk_center_id(), p_milk_type);

  -- only accept and accept-process-soon are bought; the grade sets the price
  v_accept := v_final in ('ACCEPT', 'ACCEPT_PROCESS_SOON');
  v_grade := case when not v_accept then null
                  when v_watered then 'standard'
                  when v_final = 'ACCEPT' then 'premium'
                  when m1->>'quality' = 'Good' then 'fresh'
                  else 'standard' end;
  if v_accept then
    v_market := round(v_rate * case v_grade when 'premium' then 1.06 when 'fresh' then 1.0 else 0.92 end);
    if v_watered then v_market := round(v_market * (100 - v_est) / 100.0); end if;
  end if;

  return jsonb_build_object(
    'final_decision', v_final, 'final_reason', v_reason, 'model_version', p_ai->>'model_version',
    'watered', v_watered, 'ai_decision', p_ai->>'final_decision',
    'accept', v_accept, 'quality', v_grade, 'base_rate', v_rate,
    -- model 1
    'model_quality', m1->>'quality', 'score', round((m1->>'freshness_score')::numeric)::int,
    'shelf_life_h', v_shelf, 'shelf_life_low', m1->'remaining_shelf_life_hours_low', 'shelf_life_high', m1->'remaining_shelf_life_hours_high',
    'shelf_life_if_chilled', m1->'shelf_life_if_chilled_hours', 'storage_temp_c', m1->'storage_temp_c',
    'freshness_hours', case when v_shelf is not null then least(120, greatest(0, round(v_shelf)))::int end,
    'spoilage_pct', v_risk,
    'spoilage_risk', case when v_risk is null then null when v_risk >= 60 then 'high' when v_risk >= 40 then 'medium' else 'low' end,
    'freshness', jsonb_build_object('freshness_score', round((m1->>'freshness_score')::numeric)::int),
    -- model 2
    'water_chance', v_water, 'estimated_water_pct', m2->'estimated_water_pct',
    'water_pct_low', m2->'water_pct_low', 'water_pct_high', m2->'water_pct_high',
    'water_decision', m2->>'water_decision', 'water_detected', v_wdec <> 'OK', 'water_pct', v_water,
    'adulteration_risk', case when v_water is null then null when v_water >= 80 then 'high' when v_water >= 50 then 'medium' else 'low' end,
    'adulteration_score', round(v_water)::int, 'suspected', case when v_wdec <> 'OK' then 'water' end,
    -- price
    'market_price', v_market,
    'offer_price', case when v_accept then round(v_market * s.farmer_default_pct / 100.0) end,
    'min_price', case when v_accept then ceil(v_market * s.farmer_min_pct / 100.0) end,
    'farmer_default_pct', s.farmer_default_pct, 'farmer_min_pct', s.farmer_min_pct,
    'notes', jsonb_build_array(v_reason)
  );
end;
$$;
revoke all on function public.ai_price(milk_kind, jsonb) from public, anon;
grant execute on function public.ai_price(milk_kind, jsonb) to authenticated;
