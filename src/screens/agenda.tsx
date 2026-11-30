// Общее для вкладки «Задачи»: задачи и даты готовности по дням, подписи дней, строки списка.
import { CalendarCheck } from 'lucide-react';
import { isLive, dueOf, taskSort, taskColor, containerColor, remindTimeOf, type State, type Task, type Order, type Container } from '../store';
import { colorHex, type ColorKey } from '../colors';
import { Check1 } from '../ui/kit';
import { toggleWithFlow } from './flows';
import { go, orderLink } from '../router';

// ---------- Даты ----------

export const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_OF = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const ymd = (iso: string) => iso.split('-').map(Number) as [number, number, number];

/** День недели с понедельника: 0 — Пн, 6 — Вс. */
export const weekdayOf = (iso: string) => { const [y, m, d] = ymd(iso); return (new Date(y, m - 1, d).getDay() + 6) % 7; };

/** «Пн, 1 декабря»; дата другого года — с годом: «Пт, 1 января 2027». */
export function dayTitle(iso: string, now: string) {
  const [y, m, d] = ymd(iso);
  return `${WEEKDAYS[weekdayOf(iso)]}, ${d} ${MONTHS_OF[m - 1]}${y !== ymd(now)[0] ? ` ${y}` : ''}`;
}

// ---------- Дата готовности ----------

export const readyText = (o: Order) =>
  o.novelties ? `Сегодня готовность заказа «${o.name}» — получить образцы` : `Сегодня дата готовности заказа «${o.name}»`;

/** Подпись даты готовности в списке дня: в сам день — как в «Сегодня», в другие дни — без «Сегодня». */
export const readyLabel = (o: Order, date: string, now: string) =>
  date === now ? readyText(o)
    : o.novelties ? `Готовность заказа «${o.name}» — получить образцы` : `Дата готовности заказа «${o.name}»`;

// ---------- Задачи по дням ----------

export type AgendaItem =
  | { kind: 'task'; date: string; task: Task; color: ColorKey }
  | { kind: 'ready'; date: string; order: Order; container: Container; color: ColorKey };

/**
 * Порядок внутри дня: по времени напоминания, затем по порядку контейнеров на главной, затем по порядку
 * заказов и чек-листу своего заказа. Даты готовности — в конце дня.
 */
export function agendaSort(s: State) {
  const orders = new Map(s.orders.map((o) => [o.id, o]));
  const cPos = new Map(s.containers.map((c) => [c.id, c.pos]));
  const orderOf = (it: AgendaItem) => (it.kind === 'task' ? orders.get(it.task.orderId) : it.order);
  return (a: AgendaItem, b: AgendaItem) => {
    if (a.kind !== b.kind) return a.kind === 'task' ? -1 : 1;
    if (a.kind === 'task' && b.kind === 'task') {
      const ta = remindTimeOf(a.task), tb = remindTimeOf(b.task);
      if (ta !== tb) return ta < tb ? -1 : 1;
    }
    const oa = orderOf(a), ob = orderOf(b);
    const ca = oa?.containerId ?? '', cb = ob?.containerId ?? '';
    if (ca !== cb) return (cPos.get(ca) ?? 0) - (cPos.get(cb) ?? 0) || (ca < cb ? -1 : 1);
    const ia = oa?.id ?? '', ib = ob?.id ?? '';
    if (ia !== ib) return (oa?.pos ?? 0) - (ob?.pos ?? 0) || (ia < ib ? -1 : 1);
    return a.kind === 'task' && b.kind === 'task' ? taskSort(a.task, b.task) : 0;
  };
}

/**
 * Всё, что стоит на датах: невыполненные задачи действующих заказов (на дате срока; прошедшие даты — просрочка)
 * и даты готовности действующих заказов в действующих контейнерах. Ключ — 'YYYY-MM-DD'.
 */
export function agendaByDay(s: State): Map<string, AgendaItem[]> {
  const map = new Map<string, AgendaItem[]>();
  const add = (it: AgendaItem) => { const list = map.get(it.date); if (list) list.push(it); else map.set(it.date, [it]); };
  for (const t of s.tasks) {
    if (t.done || !isLive(s, t)) continue;
    const date = dueOf(t, s);
    if (date) add({ kind: 'task', date, task: t, color: taskColor(s, t) });
  }
  for (const o of s.orders) {
    if (o.deletedAt || o.status === 'done' || !o.readyAt) continue;
    const c = s.containers.find((x) => x.id === o.containerId);
    if (!c || c.deletedAt || c.archived) continue;
    add({ kind: 'ready', date: o.readyAt, order: o, container: c, color: containerColor(c) });
  }
  const sort = agendaSort(s);
  for (const list of map.values()) list.sort(sort);
  return map;
}

// ---------- Строки ----------

/**
 * Строка задачи: отметка «Сделано», точка цвета задачи, название; время — если задано своё.
 * withContainer — название контейнера под задачей (в списках по датам, где нет карточки контейнера).
 * Нажатие открывает заказ с этой задачей.
 */
export function TaskLine({ s, t, overdue, withContainer }: { s: State; t: Task; overdue: boolean; withContainer?: boolean }) {
  const open = () => go(orderLink(t.orderId, t.id));
  const o = withContainer ? s.orders.find((x) => x.id === t.orderId) : undefined;
  const c = o && s.containers.find((x) => x.id === o.containerId);
  return (
    <div className="center-task" role="link" tabIndex={0} data-task-id={t.id} onClick={open}
      onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') open(); }}>
      <Check1 done={false} overdue={overdue} label="Отметить сделанным" onClick={() => toggleWithFlow(t.id)} />
      <span className="center-task-text">
        <span className="center-task-title"><i className="cdot" style={{ background: colorHex(taskColor(s, t)) }} />{t.title}</span>
        {c && <span className="center-task-sub">{c.name}</span>}
      </span>
      {t.time && <span className="center-time">{t.time}</span>}
    </div>
  );
}

/** Строка «дата готовности заказа»: значок цвета контейнера, нажатие открывает заказ. */
export function ReadyLine({ o, c, text, withContainer }: { o: Order; c: Container; text: string; withContainer?: boolean }) {
  return (
    <button className="center-task center-ready" onClick={() => go(`/o/${o.id}`)}>
      <CalendarCheck size={20} color={colorHex(containerColor(c))} />
      <span className="center-task-text">
        <span className="center-task-title">{text}</span>
        {withContainer && <span className="center-task-sub">{c.name}</span>}
      </span>
    </button>
  );
}

/** Список одного дня (раздел «Скоро» и выбранный день календаря). Прошедший день — просрочка: красные кольца. */
export function DayCard({ s, date, items, now }: { s: State; date: string; items: AgendaItem[]; now: string }) {
  return (
    <div className="card agenda-card">
      {items.map((it) => (it.kind === 'task'
        ? <TaskLine key={it.task.id} s={s} t={it.task} overdue={date < now} withContainer />
        : <ReadyLine key={'ready:' + it.order.id} o={it.order} c={it.container} text={readyLabel(it.order, date, now)} withContainer />))}
    </div>
  );
}
