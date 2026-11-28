// Публичные параметры подключения. Ключ publishable можно хранить в коде:
// доступ к данным закрыт правилами базы (RLS) — без входа владельца таблицы не читаются.
export const SUPABASE_URL = 'https://bzdabtoxydaylnxhqpjc.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_sDolby6jU5NZCTXI7gS51w_l3mYE5r6';

// Служебный адрес единственного владельца. Домен .invalid зарезервирован и не принимает почту,
// поэтому сбросить пароль через письмо невозможно — только из панели Supabase.
export const OWNER_EMAIL = 'owner@kontrol-postavok.invalid';
