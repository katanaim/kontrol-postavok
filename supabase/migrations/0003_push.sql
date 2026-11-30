-- Push-уведомления: напоминания приходят, даже когда сайт закрыт.
-- Устройство подписывается в браузере и сохраняет подписку в push_subscriptions (src/push.ts).
-- pg_cron каждые 5 минут вызывает функцию send-reminders: она считает напоминания по местному времени
-- каждого устройства (supabase/functions/_shared/reminders.ts) и отправляет новые, отмечая их в push_log.
-- Повторный запуск файла безопасен. Строки app_state и app_backups не трогает.

-- 1. Подписки устройств: только свои строки владельца.
create table if not exists public.push_subscriptions (
  endpoint   text primary key check (endpoint like 'https://%'),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  tz         text not null default 'Europe/Moscow' check (char_length(tz) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;

drop policy if exists "owner reads subscriptions" on public.push_subscriptions;
drop policy if exists "owner adds subscriptions" on public.push_subscriptions;
drop policy if exists "owner updates subscriptions" on public.push_subscriptions;
drop policy if exists "owner deletes subscriptions" on public.push_subscriptions;
create policy "owner reads subscriptions" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner adds subscriptions" on public.push_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "owner updates subscriptions" on public.push_subscriptions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner deletes subscriptions" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- 2. Что уже отправлено на устройство: задача — не чаще раза в день, готовность — один раз.
-- RLS включён без правил: читает и пишет только функция (service role).
create table if not exists public.push_log (
  endpoint text not null references public.push_subscriptions (endpoint) on delete cascade,
  key      text not null,
  day      date not null,
  sent_at  timestamptz not null default now(),
  primary key (endpoint, key, day)
);
alter table public.push_log enable row level security;
revoke all on public.push_log from anon, authenticated;
grant select, insert, update, delete on public.push_log to service_role;

-- 3. Вызов функции из базы.
create extension if not exists pg_net with schema extensions;

-- Ключ, по которому функция узнаёт вызов по расписанию. Создаётся случайным один раз и хранится в Vault;
-- то же значение задано секретом функции CRON_SECRET (supabase secrets set). В git его нет.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'kontrol_cron_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'kontrol_cron_secret',
      'Заголовок x-cron-secret для вызова send-reminders из pg_cron (= секрет CRON_SECRET функции)'
    );
  end if;
end
$$;

-- 4. Каждые 5 минут — отправка напоминаний (имя задачи то же: повторный запуск обновляет её, а не дублирует).
select cron.schedule(
  'kontrol-send-reminders',
  '*/5 * * * *',
  $job$
    select net.http_post(
      url := 'https://bzdabtoxydaylnxhqpjc.supabase.co/functions/v1/send-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'kontrol_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $job$
);

-- 5. Каждый день в 03:15 UTC — журнал отправок по задачам старше 60 дней больше не нужен.
-- Отметки о готовности заказа («один раз») остаются, пока жива подписка, — иначе напоминание повторилось бы.
select cron.schedule(
  'kontrol-push-log-cleanup',
  '15 3 * * *',
  $job$
    delete from public.push_log where day < current_date - 60 and key not like 'ready:%';
  $job$
);
