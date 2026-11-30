import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, ChevronDown, Pencil, Trash2, CheckCheck, RotateCcw, CalendarDays } from 'lucide-react';
import {
  useStore, orderTasks, currentOf, isOverdue, dueOf, moveTask, reorderStage, deleteOrder, setOrderStatus, taskColor, balanceDateOf,
  type Task, type State,
} from '../store';
import { colorHex } from '../colors';
import { STAGES, type StageId } from '../template';
import { TopBar, Empty, Check1, ask } from '../ui/kit';
import { Menu } from '../ui/Menu';
import { SortableBoard, BoardList, DropHeader, useDropTarget, type BoardMove } from '../ui/Sortable';
import { Comments } from '../ui/Comments';
import { useToday } from '../ui/useToday';
import { OrderSheet, TaskSheet } from './forms';
import { toggleWithFlow, offerFinish } from './flows';
import { fmtDate, fmtDateTime, fmtMoney, today } from '../dates';
import { go, replaceHash } from '../router';

function statusSub(t: Task, s: State) {
  if (t.done && t.doneAt) return { text: `Сделано ${fmtDateTime(t.doneAt)}`, tone: 'done' };
  const d = dueOf(t, s);
  if (t.etaOffset != null && !d) return { text: 'Ждём ETA', tone: 'muted' };
  if (!d) return t.kind === 'custom' && !t.done ? { text: 'Без срока', tone: 'muted' } : null;
  const at = t.time ? ` · ${t.time}` : ''; // своё время напоминания
  if (d < today()) return { text: `Просрочено · до ${fmtDate(d)}${at}`, tone: 'overdue' };
  if (d === today()) return { text: `Сегодня${at}`, tone: 'today' };
  return { text: `До ${fmtDate(d)}${at}`, tone: 'muted' };
}

/** Подпись под задачей: срок (и своё время); у «Оплатили ли баланс?» — ещё и сумма баланса, если указана. */
export function taskSub(t: Task, s: State) {
  const sub = statusSub(t, s);
  const o = t.key === 'balance' ? s.orders.find((x) => x.id === t.orderId) : undefined;
  if (o?.balance == null) return sub;
  const money = `Баланс ${fmtMoney(o.balance)}`;
  if (!sub) return { text: money, tone: 'muted' };
  return { text: `${money} · ${sub.text.charAt(0).toLowerCase()}${sub.text.slice(1)}`, tone: sub.tone };
}

/** Перенос задачи перетаскиванием: в другой этап (если нужно) и на новое место в нём. */
export function applyBoardMove(m: BoardMove) {
  if (m.from !== m.to) moveTask(m.id, m.to as StageId);
  reorderStage(m.ids);
}

// Задачи, подсказку которых важно видеть прямо в чек-листе (что приложить к пакету документов).
const NOTE_IN_LIST = new Set(['docs_pack', 'codes_export']);

// Какие этапы раскрыты — запоминаем для каждого заказа до закрытия приложения.
const openMemory = new Map<string, string[]>();

function initialOpen(s: State, orderId: string, focus?: string) {
  const saved = openMemory.get(orderId);
  const set = new Set<string>(saved ?? []);
  if (!saved) {
    // По умолчанию раскрыт этап с текущей задачей и этапы с просрочкой.
    const o = s.orders.find((x) => x.id === orderId);
    const cur = o ? currentOf(s, o) : null;
    if (cur?.kind === 'task') set.add(cur.task.stage);
    orderTasks(s, orderId).filter((t) => isOverdue(t, s)).forEach((t) => set.add(t.stage));
    if (!set.size) set.add('start');
  }
  const ft = focus ? s.tasks.find((t) => t.id === focus && t.orderId === orderId && !t.deletedAt) : null;
  if (ft) set.add(ft.stage);
  return set;
}

export function OrderScreen({ id, focus }: { id: string; focus?: string }) {
  const s = useStore();
  useToday();
  const o = s.orders.find((x) => x.id === id);
  const c = o ? s.containers.find((x) => x.id === o.containerId) : undefined;
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => initialOpen(s, id, focus));
  const [flash, setFlash] = useState<string | null>(focus ?? null);
  const listRef = useRef<HTMLDivElement>(null);
  const tasks = o ? orderTasks(s, o.id) : [];
  const cur = o ? currentOf(s, o) : null;

  useEffect(() => { openMemory.set(id, [...open]); }, [id, open]);

  // Новая задача (добавлена или возвращена) — раскрываем её этап, чтобы её было видно.
  const known = useRef<Set<string> | null>(null);
  const idsKey = tasks.map((t) => t.id).join();
  useEffect(() => {
    const ids = new Set(tasks.map((t) => t.id));
    if (known.current) {
      const added = tasks.filter((t) => !known.current!.has(t.id)).map((t) => t.stage);
      if (added.length) setOpen((p) => (added.every((st) => p.has(st)) ? p : new Set([...p, ...added])));
    }
    known.current = ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  // Переход из центра задач: показать нужную задачу и коротко её подсветить.
  useEffect(() => {
    if (!focus) return;
    replaceHash(`/o/${id}`); // «Назад» сюда — без повторной подсветки, с прежней прокруткой
    const raf = requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`[data-task-id="${focus}"]`) as HTMLElement | null;
      el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    });
    const t = setTimeout(() => setFlash(null), 2400);
    return () => { cancelAnimationFrame(raf); clearTimeout(t); };
  }, [focus, id]);

  if (!o || o.deletedAt || !c || c.deletedAt) return <div className="screen"><TopBar backTo="/" /><Empty title="Заказ не найден" text="Возможно, он в корзине." /></div>;

  const toggleStage = (sid: string) => setOpen((p) => { const n = new Set(p); n.has(sid) ? n.delete(sid) : n.add(sid); return n; });
  const pill = o.status === 'done' ? ['Завершено', 'pill-done'] : cur?.kind === 'allDone' ? ['Все выполнено', 'pill-done'] : ['В работе', 'pill-active'];
  const yesNo = (v: boolean) => (v ? 'Да' : 'Нет');
  const stages = STAGES.map((st) => ({ st, list: tasks.filter((t) => t.stage === st.id) })).filter((x) => x.list.length);

  const onMove = (m: BoardMove) => {
    applyBoardMove(m);
    if (m.from !== m.to) setOpen((p) => new Set([...p, m.to])); // этап, куда перенесли, раскрываем
  };

  const row = (t: Task, h: ReactNode) => {
    const sub = taskSub(t, s);
    const over = isOverdue(t, s);
    const note = !t.done && t.key && NOTE_IN_LIST.has(t.key) && t.note ? t.note : null;
    return (
      <div className={'task-row' + (t.done ? ' is-done' : '') + (flash === t.id ? ' is-focus' : '')} role="link" tabIndex={0} data-task-id={t.id}
        onClick={() => go(`/t/${t.id}`)}
        onKeyDown={(e) => { if (e.target === e.currentTarget && e.key === 'Enter') go(`/t/${t.id}`); }}>
        <Check1 done={t.done} overdue={over} color={colorHex(taskColor(s, t))} label={t.done ? 'Вернуть в работу' : 'Отметить сделанным'} onClick={() => toggleWithFlow(t.id)} />
        <span className="task-text">
          <span className="task-title">{t.title}</span>
          {sub && <span className={'task-sub tone-' + sub.tone}>{sub.text}</span>}
          {note && <span className="task-note">{note}</span>}
        </span>
        {h}
      </div>
    );
  };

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
              if (await ask({ title: 'Удалить заказ?', text: 'Его можно будет вернуть из корзины.', ok: 'Удалить', danger: true })) { deleteOrder(o.id); go(`/c/${c.id}`); }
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

        <div className="stages" ref={listRef}>
          <SortableBoard groups={stages.map(({ st, list }) => ({ id: st.id, ids: list.map((t) => t.id), open: open.has(st.id) }))} onMove={onMove}>
            {stages.map(({ st, list }) => (
              <Stage key={st.id} id={st.id} title={st.title} list={list} s={s} isOpen={open.has(st.id)} onToggle={() => toggleStage(st.id)} row={row} />
            ))}
          </SortableBoard>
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
            <div><dt>Баланс</dt><dd>{fmtMoney(o.balance) || '—'}</dd></div>
            <div><dt>Оплата баланса</dt><dd>{fmtDate(balanceDateOf(s, o)) || '—'}</dd></div>
          </dl>
        </section>

        <Comments type="order" id={o.id} title="Заметки заказа" />
      </div>
      <OrderSheet open={edit} onClose={() => setEdit(false)} containerId={c.id} edit={o} />
      <TaskSheet open={adding} onClose={() => setAdding(false)} orderId={o.id} />
    </div>
  );
}

function Stage({ id, title, list, s, isOpen, onToggle, row }: {
  id: string; title: string; list: Task[]; s: State; isOpen: boolean; onToggle: () => void; row: (t: Task, h: ReactNode) => ReactNode;
}) {
  const drop = useDropTarget(id);
  const hasOver = list.some((t) => isOverdue(t, s));
  const allOk = list.every((t) => t.done);
  return (
    <section className={'stage' + (isOpen ? ' is-open' : '') + (drop ? ' is-drop' : '')}>
      <DropHeader group={id}>
        <button className="stage-head" aria-expanded={isOpen} onClick={onToggle}>
          <span className="stage-title">{title}</span>
          {hasOver && <i className="stage-flag" aria-label="Есть просроченные" />}
          {allOk && !hasOver && <span className="stage-ok">Готово</span>}
          <ChevronDown size={20} className="stage-chev" />
        </button>
      </DropHeader>
      {isOpen && <BoardList className="task-list" group={id} items={list} render={row} />}
    </section>
  );
}
