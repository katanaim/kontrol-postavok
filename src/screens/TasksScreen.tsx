import { useState, type ReactNode } from 'react';
import { Bell, Container as ContainerIcon } from 'lucide-react';
import { useStore, isLive, isOverdue, isToday, dueOf, taskSort, remindTimeOf, containerColor, type State, type Task, type Order, type Container } from '../store';
import { colorHex } from '../colors';
import { TopBar, Empty } from '../ui/kit';
import { useToday } from '../ui/useToday';
import { agendaByDay, dayTitle, readyText, TaskLine, ReadyLine, DayCard } from './agenda';
import { CalendarView, resetCalendar } from './Calendar';
import { today } from '../dates';
import { go } from '../router';

export { readyText } from './agenda';

export function centerData(s: State) {
  const live = s.tasks.filter((t) => isLive(s, t) && !t.done);
  const overdue = live.filter((t) => isOverdue(t, s));
  const todayList = live.filter((t) => isToday(t, s));
  // Напоминание о дате готовности — только для действующих заказов в действующих контейнерах.
  const readyToday = s.orders.filter((o) => {
    if (o.deletedAt || o.status === 'done' || o.readyAt !== today()) return false;
    const c = s.containers.find((x) => x.id === o.containerId);
    return !!c && !c.deletedAt && !c.archived;
  });
  return { overdue, todayList, readyToday };
}

/** Сколько всего пунктов в центре задач (значок на вкладке «Задачи»): просроченные и сегодняшние. */
export const centerCount = (d: ReturnType<typeof centerData>) => d.overdue.length + d.todayList.length + d.readyToday.length;

/**
 * Порядок задач внутри карточки контейнера: по сроку и времени, затем по порядку заказов в контейнере,
 * затем по этапу и месту в чек-листе своего заказа (позиции разных заказов не сравниваются).
 */
export function centerSort(s: State) {
  const orderPos = new Map(s.orders.map((o) => [o.id, o.pos]));
  return (a: Task, b: Task) => {
    const da = dueOf(a, s) ?? '';
    const db = dueOf(b, s) ?? '';
    if (da !== db) return da < db ? -1 : 1;
    const ta = remindTimeOf(a), tb = remindTimeOf(b);
    if (ta !== tb) return ta < tb ? -1 : 1;
    if (a.orderId !== b.orderId) {
      return (orderPos.get(a.orderId) ?? 0) - (orderPos.get(b.orderId) ?? 0) || (a.orderId < b.orderId ? -1 : 1);
    }
    return taskSort(a, b);
  };
}

export type CenterGroup = { c: Container; list: Task[]; ready: Order[] };

/** Карточки контейнеров в порядке главного экрана; готовность заказов — в карточке своего контейнера. */
export function groupByContainer(s: State, tasks: Task[], ready: Order[] = []): CenterGroup[] {
  const map = new Map<string, CenterGroup>();
  const groupOf = (cid: string) => {
    let g = map.get(cid);
    if (!g) {
      const c = s.containers.find((x) => x.id === cid);
      if (!c) return null;
      g = { c, list: [], ready: [] };
      map.set(cid, g);
    }
    return g;
  };
  for (const t of tasks) {
    const o = s.orders.find((x) => x.id === t.orderId);
    if (o) groupOf(o.containerId)?.list.push(t);
  }
  const orderPos = (o: Order) => o.pos;
  for (const o of [...ready].sort((a, b) => orderPos(a) - orderPos(b))) groupOf(o.containerId)?.ready.push(o);
  const sort = centerSort(s);
  return [...map.values()].map((g) => ({ ...g, list: g.list.sort(sort) })).sort((a, b) => a.c.pos - b.c.pos);
}

/** «Скоро»: дни после сегодняшнего, где есть задачи или даты готовности, по возрастанию. */
export function soonDays(s: State, now = today()) {
  const agenda = agendaByDay(s);
  return [...agenda.keys()].filter((d) => d > now).sort().map((date) => ({ date, items: agenda.get(date)! }));
}

function Group({ s, tasks, overdue, ready }: { s: State; tasks: Task[]; overdue: boolean; ready?: Order[] }) {
  const groups = groupByContainer(s, tasks, ready);
  return (
    <div className="stack">
      {groups.map(({ c, list, ready: rd }) => (
        <div key={c.id} className={'card center-card' + (overdue ? ' is-overdue' : '')}>
          <button className="center-head" onClick={() => go(`/c/${c.id}`)}>
            <ContainerIcon size={20} strokeWidth={1.75} color={colorHex(containerColor(c))} /><b>{c.name}</b>
            {overdue && <span className="pill pill-overdue">Просрочено</span>}
          </button>
          {list.map((t) => <TaskLine key={t.id} s={s} t={t} overdue={overdue} />)}
          {rd.map((o) => <ReadyLine key={o.id} o={o} c={c} text={readyText(o)} />)}
        </div>
      ))}
    </div>
  );
}

const section = (title: string, body: ReactNode) => (
  <section className="section">
    <h2 className="section-title">{title}</h2>
    {body}
  </section>
);

function ListView({ s, now }: { s: State; now: string }) {
  const { overdue, todayList, readyToday } = centerData(s);
  const soon = soonDays(s, now);
  const hasToday = todayList.length + readyToday.length > 0;
  return (
    <>
      {!overdue.length && !hasToday && (soon.length ? <p className="center-none">На сегодня всё</p> : <Empty title="На сегодня всё" />)}
      {overdue.length > 0 && section('Просрочено', <Group s={s} tasks={overdue} overdue />)}
      {hasToday && section('Сегодня', <Group s={s} tasks={todayList} overdue={false} ready={readyToday} />)}
      {soon.length > 0 && section('Скоро', (
        <div className="days">
          {soon.map(({ date, items }) => (
            <div key={date} className="day-group">
              <h3 className="day-title">{dayTitle(date, now)}</h3>
              <DayCard s={s} date={date} items={items} now={now} />
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

type View = 'list' | 'calendar';
// Выбранный вид помним, пока приложение открыто: вернулись из заказа — снова там же.
let lastView: View = 'list';
/** Вернуть вкладку к виду по умолчанию (список, текущий месяц). */
export function resetTasksView() { lastView = 'list'; resetCalendar(); }

export function TasksScreen() {
  const s = useStore();
  const now = useToday(); // в полночь «Сегодня», «Просрочено» и «Скоро» пересчитаются сами
  const [view, setView] = useState<View>(lastView);
  const pick = (v: View) => { lastView = v; setView(v); };
  const tab = (v: View, label: string) => (
    <button type="button" className={'seg-btn' + (view === v ? ' is-on' : '')} aria-pressed={view === v} onClick={() => pick(v)}>{label}</button>
  );

  return (
    <div className="screen">
      <TopBar title="Задачи" large right={<button className="icon-btn" aria-label="Уведомления" onClick={() => go('/settings')}><Bell size={22} /></button>} />
      <div className="content">
        <div className="seg" role="group" aria-label="Вид">
          {tab('list', 'Список')}
          {tab('calendar', 'Календарь')}
        </div>
        {view === 'list' ? <ListView s={s} now={now} /> : <CalendarView s={s} now={now} />}
      </div>
    </div>
  );
}
