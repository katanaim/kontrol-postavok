// Локальные напоминания: срабатывают, пока приложение открыто или работает в фоне.
// Доставка в 11:00 при полностью закрытом приложении требует сервера Web Push (этап 2).
import { getState, isLive, dueOf, markNotified } from './store';
import { today } from './dates';

export const NOTIFY_HOUR = 11;

export const notifySupported = () => 'Notification' in window;
export const notifyPermission = () => (notifySupported() ? Notification.permission : 'unsupported');

export async function requestNotify() {
  if (!notifySupported()) return 'unsupported';
  return Notification.requestPermission();
}

async function show(title: string, body: string, tag: string, url: string) {
  const reg = await navigator.serviceWorker?.getRegistration();
  // renotify: повтор с тем же tag (ежедневное «Просрочено») снова оповещает, а не тихо заменяет вчерашнее.
  const opts = { body, tag, renotify: true, icon: `${import.meta.env.BASE_URL}icon-192.png`, data: { url } } as NotificationOptions;
  if (reg) await reg.showNotification(title, opts);
  else new Notification(title, opts);
}

/** Показать и отметить отправленным. Ошибка показа не мешает остальным напоминаниям. */
async function tryShow(key: string, title: string, body: string, url: string) {
  try {
    await show(title, body, key, url);
  } catch {
    return;
  }
  markNotified(key);
}

async function runOnce() {
  if (notifyPermission() !== 'granted') return;
  if (new Date().getHours() < NOTIFY_HOUR) return;
  const d = today();
  const s = getState();
  for (const t of s.tasks) {
    if (!isLive(s, t) || t.done) continue;
    const due = dueOf(t, s);
    if (!due || due > d) continue;
    const key = `task:${t.id}`;
    if (getState().notified[key] === d) continue;
    const o = s.orders.find((x) => x.id === t.orderId);
    const c = o && s.containers.find((x) => x.id === o.containerId);
    if (!o || !c) continue;
    // Отдельное уведомление на каждую задачу: «123 контейнер — Сделать этикетки».
    await tryShow(key, `${c.name} — ${t.title}`, due < d ? 'Просрочено' : 'Срок сегодня', `#/t/${t.id}`);
  }
  // Дата готовности: один раз на каждую дату — в сам день или при первом открытии после него.
  for (const o of s.orders) {
    if (o.deletedAt || o.status === 'done' || !o.readyAt || o.readyAt > d) continue;
    const c = s.containers.find((x) => x.id === o.containerId);
    if (!c || c.deletedAt || c.archived) continue;
    const key = `ready:${o.id}:${o.readyAt}`;
    if (getState().notified[key]) continue;
    const text = o.readyAt === d ? 'Сегодня дата готовности заказа' : 'Наступила дата готовности заказа';
    await tryShow(key, `${c.name} — ${o.name}`, text + (o.novelties ? '. Не забыть получить образцы.' : ''), `#/o/${o.id}`);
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
  void runReminders();
  setInterval(() => void runReminders(), 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void runReminders(); });
}
