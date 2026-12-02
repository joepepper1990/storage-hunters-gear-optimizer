-- Phones that asked for notifications from the Ally companion. Each phone writes its own row.
create table if not exists public.sh_push_subscriptions (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  label text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists sh_push_subscriptions_user on public.sh_push_subscriptions (user_id);
alter table public.sh_push_subscriptions enable row level security;
create policy "own push subscriptions: read" on public.sh_push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy "own push subscriptions: add" on public.sh_push_subscriptions for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own push subscriptions: change" on public.sh_push_subscriptions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "own push subscriptions: remove" on public.sh_push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));

-- The VAPID key pair the ally-push function signs with. Row-level security with no policies:
-- only the service role (inside the function) can read it.
create table if not exists public.sh_push_config (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_jwk jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.sh_push_config enable row level security;
revoke all on public.sh_push_config from anon, authenticated;
