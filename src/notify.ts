// Напоминания самого сайта: показываются, пока сайт открыт или работает в фоне.
// Когда сайт закрыт, напоминания присылает сервер (push, см. src/push.ts) — по тому же расчёту:
// что и когда напоминать, решает общий модуль supabase/functions/_shared/reminders.ts.
// Если push включён на этом устройстве, сайт напоминаний не показывает: их уже прислал сервер.
import { getState, markNotified } from './store';
import { toISO } from './dates';
import { DEFAULT_REMIND_TIME } from './colors';
import { dueReminders, shownLocally, type Reminder } from '../supabase/functions/_shared/reminders';
import { isPushActive, isNotifyMuted, refreshPush } from './push';

/** Час напоминаний по умолчанию (задача без своего времени, готовность заказа). */
export const NOTIFY_HOUR = Number(DEFAULT_REMIND_TIME.slice(0, 2));

export const notifySupported = () => 'Notification' in window;
export const notifyPermission = () => (notifySupported() ? Notification.permission : 'unsupported');

export async function requestNotify() {
  if (!notifySupported()) return 'unsupported';
  return Notification.requestPermission();
}

const pad = (n: number) => String(n).padStart(2, '0');

async function show(r: Reminder) {
  const reg = await navigator.serviceWorker?.getRegistration();
  // renotify: повтор с тем же tag (ежедневное «Просрочено») снова оповещает, а не тихо заменяет вчерашнее.
  const opts = { body: r.body, tag: r.tag, renotify: true, icon: `${import.meta.env.BASE_URL}icon-192.png`, data: { url: r.url } } as NotificationOptions;
  if (reg) await reg.showNotification(r.title, opts);
  else new Notification(r.title, opts);
}

/** Показать и отметить отправленным. Ошибка показа не мешает остальным напоминаниям. */
async function tryShow(r: Reminder) {
  try {
    await show(r);
  } catch {
    return;
  }
  markNotified(r.key);
}

async function runOnce() {
  if (notifyPermission() !== 'granted' || isNotifyMuted() || isPushActive()) return;
  const now = new Date();
  const d = toISO(now);
  // Каждое напоминание — отдельным уведомлением: «123 контейнер — Сделать этикетки».
  for (const r of dueReminders(getState(), d, `${pad(now.getHours())}:${pad(now.getMinutes())}`)) {
    if (shownLocally(r, getState().notified[r.key], d)) continue;
    await tryShow(r);
  }
}

// Запуски идут строго по очереди: следующий видит отметки предыдущего, поэтому не дублирует.
let chain: Promise<void> = Promise.resolve();
export function runReminders(): Promise<void> {
  const run = chain.then(runOnce).catch(() => undefined);
  chain = run;
  return run;
}

let started = false;
export function startReminders() {
  if (started) return;
  started = true;
  void refreshPush(); // push на этом устройстве: часовой пояс на сервере, восстановление потерянной подписки
  void runReminders();
  setInterval(() => void runReminders(), 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void runReminders(); });
}
