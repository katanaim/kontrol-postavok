// Какие напоминания положено показать сейчас — один расчёт для браузера и для сервера.
//  • src/notify.ts — пока сайт открыт (уведомления самого сайта);
//  • supabase/functions/send-reminders — push, когда сайт закрыт.
// Модуль без зависимостей и без обращения к часам: «сейчас» передаётся явно — местная дата 'YYYY-MM-DD'
// и время 'HH:MM'. Его собирают и Vite (браузер, тесты), и Deno (Edge Function): только чистый TypeScript.

/** Время напоминания по умолчанию (ТЗ 14.1); то же, что DEFAULT_REMIND_TIME в src/colors.ts. */
export const DEFAULT_REMIND_TIME = '11:00';
/** Напоминание о дате готовности заказа — всегда в 11:00. */
export const READY_REMIND_TIME = '11:00';

export type ReminderKind = 'task' | 'ready';

export type Reminder = {
  /** 'task:<id задачи>' или 'ready:<id заказа>:<дата готовности>' */
  key: string;
  /** task — каждый день, пока задача просрочена (не чаще раза в день); ready — один раз на дату готовности */
  kind: ReminderKind;
  /** «<контейнер> — <задача>» или «<контейнер> — <заказ>» */
  title: string;
  body: string;
  /** Экран приложения: '#/t/<id задачи>' или '#/o/<id заказа>' */
  url: string;
  tag: string;
  /** 'HH:MM' — с какого времени напоминание положено показать сегодня */
  time: string;
};

type Rec = Record<string, unknown>;

const records = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === 'object') : []);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/** 'H:MM' / 'HH:MM' / 'HH:MM:SS' → 'HH:MM'; всё прочее — null. */
export function normTime(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? null : `${pad(h)}:${m[2]}`;
}

/** Время напоминания задачи: своё (task.time) или 11:00. */
export const remindTimeOf = (task: { time?: unknown }) => normTime(task.time) ?? DEFAULT_REMIND_TIME;

/** Дата + n дней, без часовых поясов и перехода на летнее время. */
export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** Срок задачи: своя дата или ETA контейнера + etaOffset дней (как dueOf в src/store.ts). */
export function taskDueDate(task: Rec, container: Rec | null | undefined): string | null {
  const offset = task.etaOffset;
  if (offset == null) return isoDate(task.due);
  if (typeof offset !== 'number' || !Number.isFinite(offset)) return null;
  const transport = container?.transport as Rec | null | undefined;
  const eta = isoDate(transport?.eta);
  return eta ? addDaysISO(eta, offset) : null;
}

/**
 * Напоминания, которые положено показать к моменту date + time (местные дата и время устройства).
 * Задача: живая (не удалена; заказ есть, не удалён и не завершён; контейнер есть, не удалён и не в архиве),
 * не выполнена, со сроком; в день срока с её времени (task.time или 11:00) — «Срок сегодня», после срока
 * каждый день с того же времени — «Просрочено».
 * Готовность заказа: дата готовности сегодня или уже прошла (догоняющее), заказ живой и не завершён, с 11:00.
 * Что уже показано (сегодня или когда-либо), здесь не учитывается — это решает вызывающий код.
 */
export function dueReminders(state: unknown, date: string, time: string): Reminder[] {
  const s = (state && typeof state === 'object' ? state : {}) as Rec;
  const now = normTime(time) ?? '00:00';
  const containers = new Map<string, Rec>();
  for (const c of records(s.containers)) if (typeof c.id === 'string') containers.set(c.id, c);
  const orders = new Map<string, Rec>();
  for (const o of records(s.orders)) if (typeof o.id === 'string') orders.set(o.id, o);
  const liveContainer = (id: unknown) => {
    const c = typeof id === 'string' ? containers.get(id) : undefined;
    return c && !c.deletedAt && !c.archived ? c : null;
  };
  const liveOrder = (o: Rec | undefined) => (o && !o.deletedAt && o.status !== 'done' ? o : null);

  const out: Reminder[] = [];
  for (const t of records(s.tasks)) {
    if (typeof t.id !== 'string' || t.deletedAt || t.done) continue;
    const o = liveOrder(typeof t.orderId === 'string' ? orders.get(t.orderId) : undefined);
    const c = o && liveContainer(o.containerId);
    if (!o || !c) continue;
    const due = taskDueDate(t, c);
    if (!due || due > date) continue;
    const at = remindTimeOf(t);
    if (now < at) continue;
    const key = `task:${t.id}`;
    out.push({
      key, kind: 'task', tag: key, time: at, url: `#/t/${t.id}`,
      title: `${text(c.name)} — ${text(t.title)}`,
      body: due < date ? 'Просрочено' : 'Срок сегодня',
    });
  }
  if (now >= READY_REMIND_TIME) {
    for (const o of records(s.orders)) {
      if (typeof o.id !== 'string' || !liveOrder(o)) continue;
      const readyAt = isoDate(o.readyAt);
      if (!readyAt || readyAt > date) continue;
      const c = liveContainer(o.containerId);
      if (!c) continue;
      const key = `ready:${o.id}:${readyAt}`;
      const body = (readyAt === date ? 'Сегодня дата готовности заказа' : 'Наступила дата готовности заказа')
        + (o.novelties ? '. Не забыть получить образцы.' : '');
      out.push({ key, kind: 'ready', tag: key, time: READY_REMIND_TIME, url: `#/o/${o.id}`, title: `${text(c.name)} — ${text(o.name)}`, body });
    }
  }
  return out;
}

/** Уже показано на этом устройстве: задача — сегодня, готовность — когда-либо. mark — state.notified[key]. */
export function shownLocally(r: Reminder, mark: unknown, date: string): boolean {
  return r.kind === 'task' ? mark === date : !!mark;
}

export type PushContext = {
  /** Местная дата устройства сейчас. */
  date: string;
  /** Журнал push_log этого устройства (достаточно записей за сегодня и записей готовности). */
  sent: { key: string; day: string }[];
  /** state.notified: что и когда уже показал сам сайт (на любом устройстве). */
  notified?: unknown;
  /** Когда устройство подписалось на push — по его местному времени. */
  subscribedAt?: { date: string; time: string } | null;
};

/**
 * Сервер: какие из напоминаний отправить на устройство.
 * • Задача — не больше раза в день; готовность — один раз на устройство.
 * • Готовность, которую сайт уже показывал в один из прошлых дней, второй раз не присылаем
 *   (иначе после включения push пришли бы все давно прошедшие даты готовности).
 * • В день подписки не дублируем то, что сайт уже показал сегодня до неё (напоминание в 11:00,
 *   уведомления включили в 15:00 — второго такого же в 15:05 не будет).
 */
export function selectForPush(list: Reminder[], ctx: PushContext): Reminder[] {
  const today = new Set<string>();
  const ever = new Set<string>();
  for (const r of ctx.sent) {
    ever.add(r.key);
    if (r.day === ctx.date) today.add(r.key);
  }
  const notified = (ctx.notified && typeof ctx.notified === 'object' ? ctx.notified : {}) as Rec;
  const sub = ctx.subscribedAt;
  return list.filter((r) => {
    if (r.kind === 'task' ? today.has(r.key) : ever.has(r.key)) return false;
    const mark = isoDate(notified[r.key]);
    if (r.kind === 'ready' && mark && mark < ctx.date) return false;
    if (mark === ctx.date && sub && sub.date === ctx.date && sub.time >= r.time) return false;
    return true;
  });
}

/** Местные дата 'YYYY-MM-DD' и время 'HH:MM' в часовом поясе timeZone (IANA, например 'Europe/Moscow'). */
export function localNow(timeZone: string, at: Date = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${hour}:${get('minute')}` };
}

/** Часовой пояс, если среда выполнения его знает; иначе null. */
export function validTimeZone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}
