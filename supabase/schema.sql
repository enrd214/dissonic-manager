-- Build Manager: optional accounts and sync
-- Run this once in your Supabase project: Dashboard > SQL Editor > New query > paste > Run.

-- One row per account holds the whole app data as JSON.
create table if not exists public.app_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_data enable row level security;

-- Each signed-in user can only see and change their own row.
drop policy if exists "Read own data" on public.app_data;
create policy "Read own data" on public.app_data
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Insert own data" on public.app_data;
create policy "Insert own data" on public.app_data
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "Update own data" on public.app_data;
create policy "Update own data" on public.app_data
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Delete own data" on public.app_data;
create policy "Delete own data" on public.app_data
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Lets a signed-in user delete their own account from inside the app
-- (Apple requires in-app account deletion). Their app_data row goes with it.
create or replace function public.delete_my_account()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users where id = auth.uid();
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
