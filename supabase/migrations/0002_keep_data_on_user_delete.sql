-- Данные и резервные копии не должны исчезать вместе с пользователем.
-- Раньше user_id ссылался на auth.users с ON DELETE CASCADE: удаление владельца в панели Supabase
-- (например, чтобы «сбросить» забытый пароль) стирало все данные и все 30 дней копий.
-- Теперь строки остаются; при необходимости их можно привязать к новому владельцу:
--   update public.app_state   set user_id = '<новый id>' where user_id = '<старый id>';
--   update public.app_backups set user_id = '<новый id>' where user_id = '<старый id>';

do $$
declare r record;
begin
  for r in
    select conrelid::regclass as tbl, conname
    from pg_constraint
    where contype = 'f'
      and conrelid in ('public.app_state'::regclass, 'public.app_backups'::regclass)
      and confrelid = 'auth.users'::regclass
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end
$$;

select conrelid::regclass::text as tbl, conname
from pg_constraint
where contype = 'f' and conrelid in ('public.app_state'::regclass, 'public.app_backups'::regclass);
