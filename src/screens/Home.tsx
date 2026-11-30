import { useState, type ReactNode } from 'react';
import { Plus, ChevronRight, Container as ContainerIcon } from 'lucide-react';
import { useStore, liveOrders, currentOf, reorderContainers, isOverdue, containerColor, type State, type Order, type Container } from '../store';
import { colorHex } from '../colors';
import { SortableList } from '../ui/Sortable';
import { TopBar, Empty } from '../ui/kit';
import { useToday } from '../ui/useToday';
import { ContainerSheet } from './forms';
import { fmtDate } from '../dates';
import { go } from '../router';

export function orderLine(s: State, o: Order) {
  const cur = currentOf(s, o);
  if (cur.kind === 'done') return { text: 'Завершено', tone: 'done' as const };
  if (cur.kind === 'allDone') return { text: 'Все задачи выполнены', tone: 'done' as const };
  return { text: cur.task.title, tone: isOverdue(cur.task, s) ? ('overdue' as const) : ('active' as const) };
}

/**
 * Готовность контейнера: дата готовности его заказа; у нескольких заказов — самая поздняя из указанных
 * (контейнер уходит, когда готово всё). Нет ни одной — null.
 */
export function containerReady(s: State, c: Container): string | null {
  const dates = liveOrders(s, c.id).map((o) => o.readyAt).filter((d): d is string => !!d).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

/** Сводка на карточке: готовность и транспортные даты — всегда все четыре, пустые — «—». */
export function containerFacts(s: State, c: Container) {
  const t = c.transport;
  return [
    { label: 'Готовность', date: containerReady(s, c) },
    { label: 'ETD', date: t.etd },
    { label: 'ETA', date: t.eta },
    { label: 'Загрузка', date: t.loadDate },
  ];
}

export function ContainerCard({ s, c, handle }: { s: State; c: Container; handle?: ReactNode }) {
  const orders = liveOrders(s, c.id);
  const single = orders.length === 1 ? orders[0] : null;
  return (
    <div className="card container-card" role="link" tabIndex={0} onClick={() => go(`/c/${c.id}`)}
      onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') go(`/c/${c.id}`); }}>
      <ContainerIcon size={24} className="container-icon" strokeWidth={1.75} color={colorHex(containerColor(c))} />
      <div className="container-main">
        <p className="container-title">{single ? `${c.name} — ${single.name}` : c.name}</p>
        {orders.length === 0 && <p className="line muted">Заказов пока нет</p>}
        {single && (() => { const l = orderLine(s, single); return <p className={'line tone-' + l.tone}><i className="dot" />{l.text}</p>; })()}
        {!single && orders.map((o) => {
          const l = orderLine(s, o);
          return <p key={o.id} className={'line tone-' + l.tone}><i className="dot" /><span className="line-order">{o.name}</span> — {l.text}</p>;
        })}
      </div>
      {/* Телефон — сетка 2×2 под заказами на всю ширину карточки; широкая карточка — блок справа перед стрелкой. */}
      <dl className="container-facts">
        {containerFacts(s, c).map((f) => (
          <div key={f.label}><dt>{f.label}</dt><dd className={f.date ? undefined : 'is-empty'}>{f.date ? fmtDate(f.date) : '—'}</dd></div>
        ))}
      </dl>
      <ChevronRight size={20} className="chev" />
      {handle}
    </div>
  );
}

export function Home() {
  const s = useStore();
  useToday(); // в полночь цвета «просрочено» обновятся сами
  const [adding, setAdding] = useState(false);
  const list = s.containers.filter((c) => !c.deletedAt && !c.archived).sort((a, b) => a.pos - b.pos);
  return (
    <div className="screen">
      <TopBar title="Мои контейнеры" large />
      <div className="content">
        <button className="btn btn-soft btn-wide" onClick={() => setAdding(true)}><Plus size={20} /> Добавить контейнер</button>
        {list.length === 0 ? (
          <Empty title="Контейнеров пока нет" />
        ) : (
          <SortableList className="stack" items={list} onReorder={reorderContainers} render={(c, h) => <ContainerCard s={s} c={c} handle={h} />} />
        )}
      </div>
      <ContainerSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
