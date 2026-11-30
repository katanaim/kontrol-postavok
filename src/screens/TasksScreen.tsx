import { useState, type ReactNode } from 'react';
import { Bell, Container as ContainerIcon, CalendarCheck } from 'lucide-react';
import { useStore, isLive, isOverdue, isToday, dueOf, taskSort, type State, type Task, type Order, type Container } from '../store';
import { TopBar, Check1, Empty } from '../ui/kit';
import { useToday } from '../ui/useToday';
import { toggleWithFlow } from './flows';
import { today } from '../dates';
import { go, orderLink } from '../router';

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

/** Сколько всего пунктов в центре задач (значок на вкладке «Задачи»). */
export const centerCount = (d: ReturnType<typeof centerData>) => d.overdue.length + d.todayList.length + d.readyToday.length;

export const readyText = (o: Order) =>
  o.novelties ? `Сегодня готовность заказа «${o.name}» — получить образцы` : `Сегодня дата готовности заказа «${o.name}»`;

/**
 * Порядок задач внутри карточки контейнера: по сроку, затем по порядку заказов в контейнере,
 * затем по этапу и месту в чек-листе своего заказа (позиции разных заказов не сравниваются).
 */
export function centerSort(s: State) {
  const orderPos = new Map(s.orders.map((o) => [o.id, o.pos]));
  return (a: Task, b: Task) => {
    const da = dueOf(a, s) ?? '';
    const db = dueOf(b, s) ?? '';
    if (da !== db) return da < db ? -1 : 1;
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

function Group({ s, tasks, overdue, ready }: { s: State; tasks: Task[]; overdue: boolean; ready?: Order[] }) {
  const groups = groupByContainer(s, tasks, ready);
  const open = (t: Task) => go(orderLink(t.orderId, t.id));
  return (
    <div className="stack">
      {groups.map(({ c, list, ready: rd }) => (
        <div key={c.id} className={'card center-card' + (overdue ? ' is-overdue' : '')}>
          <button className="center-head" onClick={() => go(`/c/${c.id}`)}>
            <ContainerIcon size={20} strokeWidth={1.75} /><b>{c.name}</b>
            {overdue && <span className="pill pill-overdue">Просрочено</span>}
          </button>
          {list.map((t) => (
            <div key={t.id} className="center-task" role="link" tabIndex={0} onClick={() => open(t)}
              onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') open(t); }}>
              <Check1 done={false} overdue={overdue} label="Отметить сделанным" onClick={() => toggleWithFlow(t.id)} />
              <span className="center-task-title">{t.title}</span>
            </div>
          ))}
          {rd.map((o) => (
            <button key={o.id} className="center-task center-ready" onClick={() => go(`/o/${o.id}`)}>
              <CalendarCheck size={20} /><span className="center-task-title">{readyText(o)}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TasksScreen() {
  const s = useStore();
  useToday(); // в полночь «Сегодня» и «Просроченные» пересчитаются сами
  const { overdue, todayList, readyToday } = centerData(s);
  const [filter, setFilter] = useState<'all' | 'overdue' | 'today'>('all');
  const pick = (f: 'overdue' | 'today') => setFilter((p) => (p === f ? 'all' : f));
  const todayCount = todayList.length + readyToday.length;
  const showOver = filter !== 'today' && overdue.length > 0;
  const showToday = filter !== 'overdue' && todayCount > 0;
  const section = (title: string, body: ReactNode) => (
    <section className="section">
      <h2 className="section-title">{title}</h2>
      {body}
    </section>
  );

  return (
    <div className="screen">
      <TopBar title="Задачи" large right={<button className="icon-btn" aria-label="Уведомления" onClick={() => go('/settings')}><Bell size={22} /></button>} />
      <div className="content">
        <div className="segments">
          <button className={'segment seg-overdue' + (filter === 'overdue' ? ' is-on' : '')} onClick={() => pick('overdue')}>Просроченные ({overdue.length})</button>
          <button className={'segment seg-today' + (filter === 'today' ? ' is-on' : '')} onClick={() => pick('today')}>Сегодня ({todayCount})</button>
        </div>
        {!showOver && !showToday && (
          <Empty title={filter === 'all' ? 'На сегодня всё' : 'Здесь пусто'} />
        )}
        {showOver && section('Просроченные', <Group s={s} tasks={overdue} overdue />)}
        {showToday && section('Сегодня', <Group s={s} tasks={todayList} overdue={false} ready={readyToday} />)}
      </div>
    </div>
  );
}
