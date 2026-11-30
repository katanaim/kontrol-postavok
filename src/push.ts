// Push-уведомления: напоминания приходят, даже когда сайт закрыт.
// Браузер подписывается на push (Push API), подписка хранится в Supabase (таблица push_subscriptions),
// а сервер каждые 5 минут считает напоминания по местному времени устройства и присылает новые
// (supabase/functions/send-reminders). Пока push включён на этом устройстве, сам сайт напоминаний
// не показывает (src/notify.ts) — иначе каждое пришло бы дважды.
import { useSyncExternalStore } from 'react';
import { VAPID_PUBLIC_KEY } from './config';

/** { endpoint } — уведомления включены на этом устройстве; endpoint — подписка, сохранённая на сервере (null — ещё нет). */
export const PUSH_KEY = 'kontrol-postavok:push';
/** '1' — уведомления выключены на этом устройстве кнопкой в настройках. */
export const OFF_KEY = 'kontrol-postavok:notify-off';

export type PushStatus =
  | 'on'          // push включён на этом устройстве
  | 'off'         // push поддерживается, можно включить
  | 'denied'      // уведомления запрещены в настройках браузера
  | 'local-on'    // push нет (старый браузер), уведомления сайта включены — приходят, пока сайт открыт
  | 'local-off'   // push нет, уведомления сайта можно включить
  | 'ios-install' // iPhone/iPad в Safari: уведомления только у сайта, добавленного на экран «Домой»
  | 'ios-update'  // сайт открыт с экрана «Домой», но iOS старше 16.4
  | 'unsupported';

export type EnableResult = 'on' | 'local-on' | 'denied' | 'dismissed' | 'offline' | 'error';

// ---------- Окружение ----------

const hasNotification = () => typeof window !== 'undefined' && 'Notification' in window;

export const pushSupported = () =>
  hasNotification() && 'PushManager' in window && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // iPadOS представляется Mac'ом, но с сенсорным экраном.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
}

export function isStandalone() {
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  try { return typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches; } catch { return false; }
}

const permission = (): NotificationPermission | 'unsupported' => (hasNotification() ? Notification.permission : 'unsupported');

export const localTimeZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow'; } catch { return 'Europe/Moscow'; }
};

// ---------- Отметки на устройстве ----------

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string | null) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* хранилище недоступно — состояние не запомнится, но и не сломается */ }
}
const wanted = () => read(PUSH_KEY) != null;
function savedEndpoint(): string | null {
  try {
    const v = JSON.parse(read(PUSH_KEY) ?? 'null') as { endpoint?: unknown } | null;
    return typeof v?.endpoint === 'string' ? v.endpoint : null;
  } catch { return null; }
}
const setSaved = (endpoint: string | null) => write(PUSH_KEY, JSON.stringify({ endpoint }));

/** Уведомления выключены на этом устройстве кнопкой «Выключить» — сайт их тоже не показывает. */
export const isNotifyMuted = () => read(OFF_KEY) === '1';

/** Push работает на этом устройстве: напоминания присылает сервер, сайт их не дублирует. */
export const isPushActive = () => pushSupported() && permission() === 'granted' && !isNotifyMuted() && !!savedEndpoint();

export function pushStatus(): PushStatus {
  if (pushSupported()) {
    if (permission() === 'denied') return 'denied';
    return isPushActive() ? 'on' : 'off';
  }
  if (isIOS()) return isStandalone() ? 'ios-update' : 'ios-install';
  if (hasNotification()) {
    if (permission() === 'denied') return 'denied';
    return permission() === 'granted' && !isNotifyMuted() ? 'local-on' : 'local-off';
  }
  return 'unsupported';
}

// ---------- Подписка для экрана настроек ----------

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function subscribe(l: () => void) {
  listeners.add(l);
  // Разрешение могли поменять в настройках браузера — пересчитываем при возвращении на сайт.
  document.addEventListener('visibilitychange', l);
  return () => { listeners.delete(l); document.removeEventListener('visibilitychange', l); };
}
export const usePushStatus = () => useSyncExternalStore(subscribe, pushStatus, (): PushStatus => 'unsupported');

// ---------- Push API ----------

function keyBytes(): Uint8Array<ArrayBuffer> {
  const b64 = VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(sub: PushSubscription, key: Uint8Array) {
  const cur = sub.options?.applicationServerKey;
  if (!cur) return true; // браузер не сообщает ключ — считаем подписку нашей
  const a = new Uint8Array(cur);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('service worker не готов')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg?.active) return reg;
  return withTimeout(navigator.serviceWorker.ready, 15_000);
}

/** Действующая подписка с нашим ключом: прежняя или новая. Новую браузер оформляет только при разрешении «granted». */
async function ensureSubscription(reg: ServiceWorkerRegistration): Promise<PushSubscription> {
  const key = keyBytes();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  return sub ?? reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** Сохранить подписку и часовой пояс устройства на сервере (повторно — обновить). */
async function saveSubscription(sub: PushSubscription) {
  const json = sub.toJSON() as { keys?: { p256dh?: string; auth?: string } };
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!p256dh || !auth) throw new Error('подписка без ключей шифрования');
  const { supabase } = await import('./cloud');
  const { error } = await supabase.from('push_subscriptions').upsert(
    { endpoint: sub.endpoint, p256dh, auth, tz: localTimeZone(), updated_at: new Date().toISOString() },
    { onConflict: 'endpoint' },
  );
  if (error) throw error;
}

async function deleteSaved(endpoint: string) {
  try {
    const { supabase } = await import('./cloud');
    await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  } catch { /* без интернета: после отписки сервер получит от службы push «подписки нет» и удалит её сам */ }
}

/** Проверочное уведомление с сервера сразу после включения: видно, что вся цепочка работает. */
async function sendTestPush(endpoint: string) {
  try {
    const { supabase } = await import('./cloud');
    await supabase.functions.invoke('send-reminders', { body: { action: 'test', endpoint } });
  } catch { /* необязательно */ }
}

function requestPermission(): Promise<NotificationPermission> {
  // Старый Safari отвечает только через функцию обратного вызова, новые браузеры — обещанием.
  return new Promise((resolve) => {
    const p = Notification.requestPermission(resolve);
    if (p && typeof p.then === 'function') p.then(resolve, () => resolve(Notification.permission));
  });
}

const isNetworkError = (e: unknown) => {
  const msg = String((e as { message?: unknown })?.message ?? e);
  return (typeof navigator !== 'undefined' && navigator.onLine === false) || /fetch|network|load failed/i.test(msg);
};

// ---------- Включить / выключить / обновить ----------

/**
 * Включить уведомления на этом устройстве. Вызывать прямо из обработчика нажатия:
 * Safari показывает запрос разрешения только в ответ на действие пользователя.
 */
export async function enablePush(): Promise<EnableResult> {
  if (!hasNotification()) return 'error';
  // Ничего не ждём до запроса разрешения — иначе браузер сочтёт его не связанным с нажатием.
  const perm = Notification.permission === 'default' ? await requestPermission() : Notification.permission;
  if (perm !== 'granted') {
    emit();
    return perm === 'denied' ? 'denied' : 'dismissed';
  }
  write(OFF_KEY, null);
  if (!pushSupported()) {
    emit();
    return 'local-on';
  }
  try {
    const sub = await ensureSubscription(await registration());
    await saveSubscription(sub);
    const old = savedEndpoint();
    setSaved(sub.endpoint);
    if (old && old !== sub.endpoint) void deleteSaved(old);
    void sendTestPush(sub.endpoint);
    return 'on';
  } catch (e) {
    return isNetworkError(e) ? 'offline' : 'error';
  } finally {
    emit();
  }
}

/** Выключить уведомления на этом устройстве: и push, и уведомления самого сайта. */
export async function disablePush(): Promise<void> {
  const saved = savedEndpoint();
  write(PUSH_KEY, null);
  write(OFF_KEY, '1');
  emit();
  if (!pushSupported()) return;
  const gone = new Set<string>();
  if (saved) gone.add(saved);
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      gone.add(sub.endpoint);
      await sub.unsubscribe();
    }
  } catch { /* не отписались в браузере — без строки на сервере уведомления всё равно не придут */ }
  for (const endpoint of gone) await deleteSaved(endpoint);
}

let refreshing: Promise<void> | null = null;

/**
 * При запуске сайта: если уведомления включены на этом устройстве — обновить часовой пояс на сервере
 * и, если браузер потерял подписку (или сменил её), оформить новую.
 */
export function refreshPush(): Promise<void> {
  refreshing ??= doRefresh().catch(() => undefined).finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  if (!wanted() || !pushSupported() || isNotifyMuted()) return;
  const old = savedEndpoint();
  if (Notification.permission !== 'granted') {
    // Разрешение отозвали в настройках браузера — подписка больше не действует.
    // Включение помним: когда разрешение вернут, подписка восстановится при следующем запуске.
    if (old) {
      setSaved(null);
      emit();
      await deleteSaved(old);
    }
    return;
  }
  let sub: PushSubscription;
  try {
    sub = await ensureSubscription(await registration());
  } catch {
    // Подписку не восстановить без нажатия — до тех пор напоминания показывает сам сайт.
    if (old) {
      setSaved(null);
      emit();
    }
    return;
  }
  try {
    await saveSubscription(sub);
  } catch {
    // Нет связи. Прежняя подписка на сервере уже есть — всё работает; новую сохраним при следующем запуске.
    if (old !== sub.endpoint && old) {
      setSaved(null);
      emit();
    }
    return;
  }
  setSaved(sub.endpoint);
  emit();
  if (old && old !== sub.endpoint) await deleteSaved(old);
}
