import { useState } from 'react';
import { Bell, Container as ContainerIcon, CalendarCheck } from 'lucide-react';
import { useStore, isLive, isOverdue, isToday, dueOf, taskSort, type State, type Task } from '../store';
import { TopBar, Check1, Empty } from '../ui/kit';
import { toggleWithFlow } from './flows';
import { fmtShort, today } from '../dates';
import { go } from '../router';

export function centerData(s: State) {
  const live = s.tasks.filter((t) => isLive(s, t) && !t.done);
  const overdue = live.filter((t) => isOverdue(t, s));
  const todayList = live.filter((t) => isToday(t, s));
  const readyToday = s.orders.filter((o) => {
    if (o.deletedAt || o.readyAt !== today()) return false;
    const c = s.containers.find((x) => x.id === o.containerId);
    return c && !c.deletedAt && !c.archived;
  });
  return { overdue, todayList, readyToday };
}

function groupByContainer(s: State, tasks: Task[]) {
  const map = new Map<string, Task[]>();
  for (const t of tasks) {
    const cid = s.orders.find((o) => o.id === t.orderId)!.containerId;
    map.set(cid, [...(map.get(cid) ?? []), t]);
  }
  return [...map.entries()]
    .map(([cid, list]) => ({ c: s.containers.find((x) => x.id === cid)!, list: list.sort((a, b) => (dueOf(a, s)! < dueOf(b, s)! ? -1 : 1) || taskSort(a, b)) }))
    .sort((a, b) => a.c.pos - b.c.pos);
}

function Group({ s, tasks, overdue, extra }: { s: State; tasks: Task[]; overdue: boolean; extra?: { cid: string; node: React.ReactNode }[] }) {
  const groups = groupByContainer(s, tasks);
  for (const e of extra ?? []) if (!groups.find((g) => g.c.id === e.cid)) groups.push({ c: s.containers.find((x) => x.id === e.cid)!, list: [] });
  return (
    <div className="stack">
      {groups.map(({ c, list }) => (
        <div key={c.id} className={'card center-card' + (overdue ? ' is-overdue' : '')}>
          <button className="center-head" onClick={() => go(`/c/${c.id}`)}>
            <ContainerIcon size={20} strokeWidth={1.75} /><b>{c.name}</b>
            {overdue && <span className="pill pill-overdue">Просрочено</span>}
          </button>
          {list.map((t) => (
            <div key={t.id} className="center-task" role="link" tabIndex={0} onClick={() => go(`/t/${t.id}`)} onKeyDown={(e) => e.key === 'Enter' && go(`/t/${t.id}`)}>
              <Check1 done={false} overdue={overdue} label="Отметить сделанным" onClick={() => toggleWithFlow(t.id)} />
              <span className="center-task-title">{t.title}</span>
              {overdue && <span className="center-date">{fmtShort(dueOf(t, s))}</span>}
            </div>
          ))}
          {extra?.filter((e) => e.cid === c.id).map((e, i) => <div key={i}>{e.node}</div>)}
        </div>
      ))}
    </div>
  );
}

export function TasksScreen() {
  const s = useStore();
  const { overdue, todayList, readyToday } = centerData(s);
  const [filter, setFilter] = useState<'all' | 'overdue' | 'today'>('all');
  const pick = (f: 'overdue' | 'today') => setFilter((p) => (p === f ? 'all' : f));
  const showOver = filter !== 'today' && overdue.length > 0;
  const showToday = filter !== 'overdue' && (todayList.length > 0 || readyToday.length > 0);
  const readyExtra = readyToday.map((o) => ({
    cid: o.containerId,
    node: (
      <button className="center-task center-ready" onClick={() => go(`/o/${o.id}`)}>
        <CalendarCheck size={20} /><span className="center-task-title">Сегодня дата готовности заказа «{o.name}»</span>
      </button>
    ),
  }));

  return (
    <div className="screen">
      <TopBar title="Задачи" large right={<button className="icon-btn" aria-label="Уведомления" onClick={() => go('/settings')}><Bell size={22} /></button>} />
      <div className="content">
        <div className="segments">
          <button className={'segment seg-overdue' + (filter === 'overdue' ? ' is-on' : '')} onClick={() => pick('overdue')}>Просроченные ({overdue.length})</button>
          <button className={'segment seg-today' + (filter === 'today' ? ' is-on' : '')} onClick={() => pick('today')}>Сегодня ({todayList.length})</button>
        </div>
        {!showOver && !showToday && (
          <Empty title={filter === 'all' ? 'На сегодня всё' : 'Здесь пусто'} text="Здесь появляются только просроченные задачи и задачи со сроком на сегодня." />
        )}
        {showOver && (
          <section className="section">
            <h2 className="section-title">Просроченные</h2>
            <Group s={s} tasks={overdue} overdue />
          </section>
        )}
        {showToday && (
          <section className="section">
            <h2 className="section-title">Сегодня</h2>
            <Group s={s} tasks={todayList} overdue={false} extra={readyExtra} />
          </section>
        )}
      </div>
    </div>
  );
}
