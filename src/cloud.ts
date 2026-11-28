import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY, OWNER_EMAIL } from './config';

export const AUTH_KEY = 'kontrol-postavok:auth';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: AUTH_KEY, detectSessionInUrl: false },
});

/** Сессия сохранена на устройстве — пароль больше не спрашиваем, даже без интернета. */
export const hasStoredSession = () => { try { return !!localStorage.getItem(AUTH_KEY); } catch { return false; } };

export async function ownerExists(): Promise<boolean> {
  const { data, error } = await supabase.rpc('owner_exists');
  if (error) throw error;
  return !!data;
}

export function authErrorText(e: unknown): string {
  const err = e as { code?: string; status?: number; message?: string; name?: string };
  const msg = err?.message ?? '';
  if (err?.code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'Неверный пароль';
  if (err?.status === 429 || err?.code === 'over_request_rate_limit') return 'Слишком много попыток. Подождите пару минут.';
  if (err?.code === 'weak_password') return 'Пароль слишком простой — нужно не меньше 8 символов.';
  if (err?.name === 'AuthRetryableFetchError' || /fetch|network|load failed/i.test(msg)) return 'Нет связи с сервером. Проверьте интернет.';
  return msg || 'Что-то пошло не так. Попробуйте ещё раз.';
}

export async function createOwner(password: string) {
  const { data, error } = await supabase.auth.signUp({ email: OWNER_EMAIL, password });
  if (error) throw error;
  if (!data.session) throw new Error('Пароль сохранён, но войти не удалось. Обновите страницу и введите пароль.');
}

export async function signIn(password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email: OWNER_EMAIL, password });
  if (error) throw error;
}

export async function changePassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}
