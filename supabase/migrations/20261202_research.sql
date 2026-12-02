-- Evidence the Ally companion records for the research studies (Luck and mutations, grading,
-- authentication). Append-only from the companion; each observation is kept once per key.
create table if not exists public.sh_research_observations (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null,
  kind text not null check (kind in ('history', 'item', 'auth')),
  observed_at timestamptz not null,
  data jsonb not null,
  source text,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
create index if not exists sh_research_observations_kind on public.sh_research_observations (user_id, kind, observed_at);
alter table public.sh_research_observations enable row level security;
create policy "own research: read" on public.sh_research_observations for select to authenticated using (user_id = (select auth.uid()));
create policy "own research: add" on public.sh_research_observations for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own research: remove" on public.sh_research_observations for delete to authenticated using (user_id = (select auth.uid()));

-- Small summaries the phone reads instead of raw observations.
create or replace view public.sh_research_mutations with (security_invoker = true) as
  select coalesce(tag, 'None') as mutation, count(*)::int as seen,
         count(*) filter (where (data->>'arrival')::boolean)::int as on_arrival
  from public.sh_research_observations o
  left join lateral jsonb_array_elements_text(case when jsonb_array_length(o.data->'mutations') > 0 then o.data->'mutations' else null end) as tag on true
  where o.kind = 'history' and not coalesce((o.data->>'mutationsUnknown')::boolean, false)
  group by 1;
create or replace view public.sh_research_counts with (security_invoker = true) as
  select kind, count(*)::int as observations, min(observed_at) as first_at, max(observed_at) as last_at
  from public.sh_research_observations group by kind;
create or replace view public.sh_research_auth with (security_invoker = true) as
  select data->>'certificate' as certificate, data->>'effect' as effect, count(*)::int as rolls,
         round(avg((data->>'value')::numeric), 1) as average, min((data->>'value')::numeric) as lowest, max((data->>'value')::numeric) as highest
  from public.sh_research_observations where kind = 'auth' group by 1, 2;
grant select on public.sh_research_mutations, public.sh_research_counts, public.sh_research_auth to authenticated;

-- Auctions won (lot and winning bid), from the AUCTION WON screen.
alter table public.sh_research_observations drop constraint if exists sh_research_observations_kind_check;
alter table public.sh_research_observations add constraint sh_research_observations_kind_check check (kind in ('history', 'item', 'auth', 'auction'));
