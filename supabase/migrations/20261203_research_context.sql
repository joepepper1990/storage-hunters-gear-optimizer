-- What the main screen showed (Luck total, game clock, event banner), for the Luck and mutation studies.
alter table public.sh_research_observations drop constraint if exists sh_research_observations_kind_check;
alter table public.sh_research_observations add constraint sh_research_observations_kind_check check (kind in ('history', 'item', 'auth', 'auction', 'context'));
