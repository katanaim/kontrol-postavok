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
  const opts: NotificationOptions = { body, tag, icon: `${import.meta.env.BASE_URL}icon.svg`, data: { url } };
  if (reg) await reg.showNotification(title, opts);
  else new Notification(title, opts);
}

export async function runReminders() {
  if (notifyPermission() !== 'granted') return;
  if (new Date().getHours() < NOTIFY_HOUR) return;
  const s = getState();
  const d = today();
  for (const t of s.tasks) {
    if (!isLive(s, t) || t.done) continue;
    const due = dueOf(t, s);
    if (!due || due > d) continue;
    const key = `task:${t.id}`;
    if (s.notified[key] === d) continue;
    const o = s.orders.find((x) => x.id === t.orderId)!;
    const c = s.containers.find((x) => x.id === o.containerId)!;
    // Отдельное уведомление на каждую задачу: «123 контейнер — Сделать этикетки».
    await show(`${c.name} — ${t.title}`, due < d ? 'Просрочено' : 'Срок сегодня', key, `#/t/${t.id}`);
    markNotified(key);
  }
  for (const o of s.orders) {
    if (o.deletedAt || o.readyAt !== d) continue;
    const c = s.containers.find((x) => x.id === o.containerId);
    if (!c || c.deletedAt || c.archived) continue;
    const key = `ready:${o.id}:${o.readyAt}`;
    if (s.notified[key] === d) continue;
    await show(`${c.name} — ${o.name}`, 'Сегодня дата готовности заказа' + (o.novelties ? '. Не забыть получить образцы.' : ''), key, `#/o/${o.id}`);
    markNotified(key);
  }
}

let started = false;
export function startReminders() {
  if (started) return;
  started = true;
  runReminders();
  setInterval(runReminders, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) runReminders(); });
}
