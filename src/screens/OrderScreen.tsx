import { useMemo, useState } from 'react';
import { Plus, ChevronDown, Pencil, Trash2, CheckCheck, RotateCcw, CalendarDays } from 'lucide-react';
import { useStore, orderTasks, currentOf, isOverdue, isToday, dueOf, reorderStage, deleteOrder, setOrderStatus, type Task, type State } from '../store';
import { STAGES } from '../template';
import { TopBar, Empty, Check1, ask } from '../ui/kit';
import { Menu } from '../ui/Menu';
import { SortableList } from '../ui/Sortable';
import { Comments } from '../ui/Comments';
import { OrderSheet, TaskSheet } from './forms';
import { toggleWithFlow, offerFinish } from './flows';
import { fmtDate, fmtDateTime, fmtMoney, today } from '../dates';
import { go } from '../router';

export function taskSub(t: Task, s: State) {
  if (t.done && t.doneAt) return { text: `Сделано ${fmtDateTime(t.doneAt)}`, tone: 'done' };
  const d = dueOf(t, s);
  if (t.etaOffset != null && !d) return { text: `ETA − ${-t.etaOffset} дн. · ждём ETA`, tone: 'muted' };
  if (!d) return null;
  if (d < today()) return { text: `Просрочено · до ${fmtDate(d)}`, tone: 'overdue' };
  if (d === today()) return { text: 'Сегодня', tone: 'today' };
  return { text: `До ${fmtDate(d)}`, tone: 'muted' };
}

export function OrderScreen({ id }: { id: string }) {
  const s = useStore();
  const o = s.orders.find((x) => x.id === id);
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const tasks = o ? orderTasks(s, o.id) : [];
  const cur = o ? currentOf(s, o) : null;

  // По умолчанию раскрыт этап с текущей задачей и этапы с просрочкой.
  const initial = useMemo(() => {
    const set = new Set<string>();
    if (cur?.kind === 'task') set.add(cur.task.stage);
    tasks.filter((t) => isOverdue(t, s)).forEach((t) => set.add(t.stage));
    if (!set.size) set.add('start');
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const [open, setOpen] = useState<Set<string>>(initial);

  if (!o || o.deletedAt) return <div className="screen"><TopBar backTo="/" /><Empty title="Заказ не найден" text="Возможно, он в корзине." /></div>;
  const c = s.containers.find((x) => x.id === o.containerId)!;
  const toggleStage = (sid: string) => setOpen((p) => { const n = new Set(p); n.has(sid) ? n.delete(sid) : n.add(sid); return n; });
  const pill = o.status === 'done' ? ['Завершено', 'pill-done'] : cur?.kind === 'allDone' ? ['Все выполнено', 'pill-done'] : ['В работе', 'pill-active'];
  const yesNo = (v: boolean) => (v ? 'Да' : 'Нет');

  return (
    <div className="screen">
      <TopBar backTo={`/c/${c.id}`} title={o.name} right={
        <Menu items={[
          { label: 'Изменить параметры', icon: <Pencil size={18} />, onClick: () => setEdit(true) },
          o.status === 'done'
            ? { label: 'Вернуть в работу', icon: <RotateCcw size={18} />, onClick: () => setOrderStatus(o.id, 'active') }
            : { label: 'Завершить заказ', icon: <CheckCheck size={18} />, onClick: async () => {
                if (await ask({ title: 'Завершить заказ?', text: cur?.kind === 'task' ? 'В заказе остались невыполненные задачи.' : undefined, ok: 'Завершить' })) setOrderStatus(o.id, 'done');
              } },
          { label: 'Удалить заказ', icon: <Trash2 size={18} />, danger: true, onClick: async () => {
              if (await ask({ title: 'Удалить заказ?', text: 'Заказ со всеми задачами и заметками переместится в корзину.', ok: 'Удалить', danger: true })) { deleteOrder(o.id); go(`/c/${c.id}`); }
            } },
        ]} />
      } />
      <div className="content">
        <p className="subtitle">{c.name}</p>
        <div className="summary">
          <span className={'summary-date' + (o.readyAt === today() ? ' is-today' : '')}>
            <CalendarDays size={18} />{o.readyAt ? `Готовность: ${fmtDate(o.readyAt)}` : 'Дата готовности не указана'}
          </span>
          <span className={'pill ' + pill[1]}>{pill[0]}</span>
        </div>

        {o.status === 'active' && cur?.kind === 'allDone' && (
          <div className="banner banner-done">
            <span>Все задачи выполнены. Завершить заказ?</span>
            <button className="btn btn-quiet sm" onClick={() => offerFinish(o.id)}>Завершить</button>
          </div>
        )}

        <div className="stages">
          {STAGES.map((st) => {
            const list = tasks.filter((t) => t.stage === st.id);
            if (!list.length) return null;
            const isOpen = open.has(st.id);
            const hasOver = list.some((t) => isOverdue(t, s));
            const allOk = list.every((t) => t.done);
            return (
              <section key={st.id} className={'stage' + (isOpen ? ' is-open' : '')}>
                <button className="stage-head" aria-expanded={isOpen} onClick={() => toggleStage(st.id)}>
                  <span className="stage-title">{st.title}</span>
                  {hasOver && <i className="stage-flag" aria-label="Есть просроченные" />}
                  {allOk && !hasOver && <span className="stage-ok">Готово</span>}
                  <ChevronDown size={20} className="stage-chev" />
                </button>
                {isOpen && (
                  <SortableList className="task-list" items={list} onReorder={reorderStage} render={(t, h) => {
                    const sub = taskSub(t, s);
                    const over = isOverdue(t, s);
                    return (
                      <div className={'task-row' + (t.done ? ' is-done' : '')} role="link" tabIndex={0}
                        onClick={() => go(`/t/${t.id}`)} onKeyDown={(e) => e.key === 'Enter' && go(`/t/${t.id}`)}>
                        <Check1 done={t.done} overdue={over} label={t.done ? 'Вернуть в работу' : 'Отметить сделанным'} onClick={() => toggleWithFlow(t.id)} />
                        <span className="task-text">
                          <span className="task-title">{t.title}</span>
                          {sub && <span className={'task-sub tone-' + sub.tone}>{sub.text}</span>}
                        </span>
                        {h}
                      </div>
                    );
                  }} />
                )}
              </section>
            );
          })}
        </div>
        {o.status === 'active' && <button className="btn btn-soft btn-wide mt" onClick={() => setAdding(true)}><Plus size={20} /> Добавить задачу</button>}

        <section className="section">
          <div className="section-head">
            <h2 className="section-title">Параметры заказа</h2>
            <button className="text-btn" onClick={() => setEdit(true)}>Изменить</button>
          </div>
          <dl className="card params">
            <div><dt>Новинки</dt><dd>{yesNo(o.novelties)}</dd></div>
            <div><dt>«Честный знак»</dt><dd>{yesNo(o.chz)}</dd></div>
            {o.chz && <div><dt>АТК</dt><dd>{yesNo(o.atk)}</dd></div>}
            <div><dt>Дата размещения</dt><dd>{fmtDate(o.placedAt) || '—'}</dd></div>
            <div><dt>Сумма заказа</dt><dd>{fmtMoney(o.amount) || '—'}</dd></div>
            <div><dt>Скидки</dt><dd>{yesNo(o.discount)}</dd></div>
            <div><dt>Аванс</dt><dd>{fmtMoney(o.advance) || '—'}</dd></div>
            <div><dt>Депозит</dt><dd>{fmtMoney(o.deposit) || '—'}</dd></div>
          </dl>
        </section>

        <Comments type="order" id={o.id} title="Заметки заказа" />
      </div>
      <OrderSheet open={edit} onClose={() => setEdit(false)} containerId={c.id} edit={o} />
      <TaskSheet open={adding} onClose={() => setAdding(false)} orderId={o.id} />
    </div>
  );
}
