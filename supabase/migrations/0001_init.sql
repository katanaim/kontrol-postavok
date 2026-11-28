-- Контроль поставок: один владелец, всё состояние приложения хранится одним документом.
-- Применено к проекту kontrol-postavok (bzdabtoxydaylnxhqpjc).

-- 1. Владелец только один: после первой регистрации новые пользователи не создаются.
create or replace function public.only_one_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users) then
    raise exception 'Регистрация закрыта: владелец уже создан';
  end if;
  return new;
end
$$;
revoke all on function public.only_one_owner() from public, anon, authenticated;

drop trigger if exists only_one_owner on auth.users;
create trigger only_one_owner
  before insert on auth.users
  for each row execute function public.only_one_owner();

-- Нужен экрану входа: показать «Придумай пароль» или «Введи пароль».
create or replace function public.owner_exists()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.users);
$$;
revoke all on function public.owner_exists() from public;
grant execute on function public.owner_exists() to anon, authenticated;

-- 2. Состояние приложения. version растёт при каждом сохранении — по нему ловим конфликты устройств.
create table if not exists public.app_state (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null,
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;

drop policy if exists "owner reads state" on public.app_state;
drop policy if exists "owner inserts state" on public.app_state;
drop policy if exists "owner updates state" on public.app_state;
create policy "owner reads state" on public.app_state
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner inserts state" on public.app_state
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner updates state" on public.app_state
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.app_state from anon;
grant select, insert, update on public.app_state to authenticated;

-- 3. Резервные копии на сервере: ежедневно + перед важными действиями. Хранятся 30 дней.
create table if not exists public.app_backups (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reason     text not null,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists app_backups_user_created on public.app_backups (user_id, created_at desc);
alter table public.app_backups enable row level security;

drop policy if exists "owner reads backups" on public.app_backups;
drop policy if exists "owner adds backups" on public.app_backups;
create policy "owner reads backups" on public.app_backups
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner adds backups" on public.app_backups
  for insert to authenticated with check (user_id = (select auth.uid()));

revoke all on public.app_backups from anon;
grant select, insert on public.app_backups to authenticated;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

-- Каждый день в 02:00 UTC (05:00 по Москве): копия + удаление копий старше 30 дней.
select cron.schedule(
  'kontrol-daily-backup',
  '0 2 * * *',
  $job$
    insert into public.app_backups (user_id, reason, data)
      select user_id, 'Ежедневная копия на сервере', data from public.app_state;
    delete from public.app_backups where created_at < now() - interval '30 days';
  $job$
);
