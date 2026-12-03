-- Luck vs mutations: each pickup (an Item History arrival with its mutations read) with the Luck
-- the Ally last saw before it (HUD total or Luck panel, at most 30 minutes earlier) and any event
-- banner from the 15 minutes before it. Grouped by event and Luck band; own rows only (RLS).
create or replace view public.sh_research_luck_mutations with (security_invoker = true) as
  with arrivals as (
    select jsonb_array_length(coalesce(o.data->'mutations', '[]'::jsonb)) > 0 as mutated,
      (select (c.data->>'luck')::numeric from public.sh_research_observations c
        where c.user_id = o.user_id and c.kind = 'context' and c.data ? 'luck'
          and c.observed_at <= o.observed_at and c.observed_at > o.observed_at - interval '30 minutes'
        order by c.observed_at desc limit 1) as luck,
      (select c.data->>'event' from public.sh_research_observations c
        where c.user_id = o.user_id and c.kind = 'context' and c.data ? 'event'
          and c.observed_at <= o.observed_at and c.observed_at > o.observed_at - interval '15 minutes'
        order by c.observed_at desc limit 1) as event
    from public.sh_research_observations o
    where o.kind = 'history' and coalesce((o.data->>'arrival')::boolean, false)
      and not coalesce((o.data->>'mutationsUnknown')::boolean, false)
  )
  select coalesce(event, 'None') as event,
    case when luck is null then 'Unknown' when luck < 1000 then 'Under 1,000%' when luck < 1500 then '1,000–1,499%' else '1,500% and over' end as luck_band,
    count(*)::int as arrivals, count(*) filter (where mutated)::int as mutated
  from arrivals group by 1, 2;
grant select on public.sh_research_luck_mutations to authenticated;
