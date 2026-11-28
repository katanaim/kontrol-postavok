import { useState } from 'react';
import { Plus, ChevronRight, Truck, Pencil, Archive, Trash2, RotateCcw, CalendarDays, Circle, CheckCircle2 } from 'lucide-react';
import { useStore, liveOrders, currentOf, isOverdue, setArchived, deleteContainer } from '../store';
import { TopBar, Empty, ask } from '../ui/kit';
import { Menu } from '../ui/Menu';
import { Comments } from '../ui/Comments';
import { ContainerSheet, OrderSheet } from './forms';
import { fmtDate, toISO } from '../dates';
import { go } from '../router';

export function ContainerScreen({ id }: { id: string }) {
  const s = useStore();
  const c = s.containers.find((x) => x.id === id);
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  if (!c || c.deletedAt) return <div className="screen"><TopBar backTo="/" /><Empty title="Контейнер не найден" text="Возможно, он в корзине." /></div>;

  const orders = liveOrders(s, c.id);
  const allDone = orders.length > 0 && orders.every((o) => o.status === 'done');
  const t = c.transport;
  const transportSub = t.eta || t.etd || t.loadDate
    ? [t.etd && `ETD ${fmtDate(t.etd)}`, t.eta && `ETA ${fmtDate(t.eta)}`].filter(Boolean).join('   ') || `Загрузка ${fmtDate(t.loadDate)}`
    : 'Пока не заполнены';

  return (
    <div className="screen">
      <TopBar backTo={c.archived ? '/archive' : '/'} title={c.name} right={
        <Menu items={[
          { label: 'Изменить', icon: <Pencil size={18} />, onClick: () => setEdit(true) },
          c.archived
            ? { label: 'Вернуть в работу', icon: <RotateCcw size={18} />, onClick: () => setArchived(c.id, false) }
            : { label: 'В архив', icon: <Archive size={18} />, onClick: async () => {
                if (await ask({ title: 'Переместить в архив?', text: 'Контейнер исчезнет с главного экрана. Вернуть его можно из раздела «Архив».', ok: 'В архив' })) { setArchived(c.id, true); go('/'); }
              } },
          { label: 'Удалить', icon: <Trash2 size={18} />, danger: true, onClick: async () => {
              if (await ask({ title: 'Удалить контейнер?', text: 'Контейнер со всеми заказами, задачами и заметками переместится в корзину. Его можно будет восстановить.', ok: 'Удалить', danger: true })) { deleteContainer(c.id); go('/'); }
            } },
        ]} />
      } />
      <div className="content">
        <p className="subtitle">№ {c.number}</p>

        {c.archived && (
          <div className="banner">
            <span>Контейнер в архиве</span>
            <button className="btn btn-quiet sm" onClick={() => setArchived(c.id, false)}>Вернуть в работу</button>
          </div>
        )}
        {!c.archived && allDone && (
          <div className="banner banner-done">
            <span>Все заказы завершены. Архивировать контейнер?</span>
            <button className="btn btn-quiet sm" onClick={async () => {
              if (await ask({ title: 'Переместить в архив?', text: 'Вернуть контейнер можно из раздела «Архив».', ok: 'В архив' })) { setArchived(c.id, true); go('/'); }
            }}>В архив</button>
          </div>
        )}

        <button className="card nav-card" onClick={() => go(`/c/${c.id}/transport`)}>
          <Truck size={24} strokeWidth={1.75} className="nav-card-icon" />
          <span className="nav-card-text"><b>Транспортные данные</b><span>{transportSub}</span></span>
          <ChevronRight size={20} className="chev" />
        </button>

        <section className="section">
          <h2 className="section-title">Заказы</h2>
          {orders.length === 0 && <p className="muted pad">Пока нет заказов.</p>}
          <div className="stack">
            {orders.map((o) => {
              const cur = currentOf(s, o);
              const over = cur.kind === 'task' && isOverdue(cur.task, s);
              const pill = cur.kind === 'done' ? ['Завершено', 'pill-done'] : cur.kind === 'allDone' ? ['Все выполнено', 'pill-done'] : ['В работе', 'pill-active'];
              return (
                <button key={o.id} className={'card order-card' + (o.status === 'done' ? ' is-finished' : '')} onClick={() => go(`/o/${o.id}`)}>
                  <span className="order-head">
                    <b>{o.name}</b>
                    <span className={'pill ' + pill[1]}>{pill[0]}</span>
                  </span>
                  {cur.kind === 'task' && (
                    <span className={'order-line' + (over ? ' tone-overdue' : '')}><Circle size={18} />{cur.task.title}</span>
                  )}
                  {cur.kind !== 'task' && (
                    <span className="order-line tone-done"><CheckCircle2 size={18} />{cur.kind === 'done' ? 'Заказ завершён' : 'Ожидает завершения'}</span>
                  )}
                  {o.status === 'done' && o.doneAt
                    ? <span className="order-line muted"><CalendarDays size={18} />Завершено: {fmtDate(toISO(new Date(o.doneAt)))}</span>
                    : o.readyAt && <span className="order-line muted"><CalendarDays size={18} />Готовность: {fmtDate(o.readyAt)}</span>}
                </button>
              );
            })}
          </div>
          {!c.archived && <button className="btn btn-primary btn-wide mt" onClick={() => setAdding(true)}><Plus size={20} /> Добавить заказ</button>}
        </section>

        <Comments type="container" id={c.id} title="Заметки контейнера" />
      </div>
      <ContainerSheet open={edit} onClose={() => setEdit(false)} edit={c} />
      <OrderSheet open={adding} onClose={() => setAdding(false)} containerId={c.id} />
    </div>
  );
}
