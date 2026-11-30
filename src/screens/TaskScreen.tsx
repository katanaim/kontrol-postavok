import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Layers, Trash2, Check, RotateCcw, Info, Truck, ChevronRight } from 'lucide-react';
import { useStore, getState, dueOf, isOverdue, setTaskDue, moveTask, renameTask, deleteTask, restoreEtaRule } from '../store';
import { STAGES, TEMPLATE, type StageId } from '../template';
import { TopBar, Empty, DateField, ask } from '../ui/kit';
import { Menu } from '../ui/Menu';
import { Comments } from '../ui/Comments';
import { toggleWithFlow } from './flows';
import { fmtDateTime } from '../dates';
import { useToday } from '../ui/useToday';
import { transportSummary } from './ContainerScreen';
import { back, go } from '../router';

export function TaskScreen({ id }: { id: string }) {
  const s = useStore();
  useToday();
  const t = s.tasks.find((x) => x.id === id);
  const o = t ? s.orders.find((x) => x.id === t.orderId) : undefined;
  const c = o ? s.containers.find((x) => x.id === o.containerId) : undefined;

  // Название своей задачи сохраняется само: через ~0,6 с после ввода, при уходе с поля и при закрытии.
  const [title, setTitle] = useState(t?.title ?? '');
  const titleRef = useRef(title);
  titleRef.current = title;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitTitle = useRef(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const cur = getState().tasks.find((x) => x.id === id && !x.deletedAt);
    const v = titleRef.current.trim();
    if (cur && v && v !== cur.title) renameTask(id, v);
  }).current;
  useEffect(() => {
    // Название поменялось не отсюда — показываем новое (своё сохранённое не трогаем, чтобы не съесть пробел).
    if (t && t.title !== titleRef.current.trim()) setTitle(t.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.title]);
  useEffect(() => {
    const flush = () => { if (timer.current) commitTitle(); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [commitTitle]);

  if (!t || t.deletedAt || !o || o.deletedAt || !c || c.deletedAt) return <div className="screen"><TopBar backTo="/" /><Empty title="Задача не найдена" text="Возможно, она в корзине." /></div>;
  const due = dueOf(t, s);
  const over = isOverdue(t, s);
  const tpl = TEMPLATE.find((x) => x.key === t.key);
  const etaRule = tpl?.etaOffset != null;

  return (
    <div className="screen">
      <TopBar backTo={`/o/${o.id}`} title="Задача" right={t.kind === 'custom' ? (
        <Menu items={[{ label: 'Удалить задачу', icon: <Trash2 size={18} />, danger: true, onClick: async () => {
          if (await ask({ title: 'Удалить задачу?', text: 'Её можно будет вернуть из корзины.', ok: 'Удалить', danger: true })) { deleteTask(t.id); back(`/o/${o.id}`); }
        } }]} />
      ) : undefined} />
      <div className="content">
        <p className="subtitle"><button type="button" className="subtitle-link" onClick={() => go(`/o/${o.id}`)}>{c.name} — {o.name}</button></p>
        {t.kind === 'custom' ? (
          <textarea className="task-title-input" rows={1} value={title} aria-label="Название задачи"
            onChange={(e) => {
              setTitle(e.target.value);
              titleRef.current = e.target.value;
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(commitTitle, 600);
            }}
            onBlur={() => { commitTitle(); if (!titleRef.current.trim()) setTitle(t.title); }} />
        ) : <h2 className="task-heading">{t.title}</h2>}

        {t.done ? (
          <div className="status-done">
            <span className="status-done-text"><Check size={18} strokeWidth={2.5} />Сделано {t.doneAt ? fmtDateTime(t.doneAt) : ''}</span>
            <button className="btn btn-quiet sm" onClick={() => toggleWithFlow(t.id)}><RotateCcw size={16} /> Вернуть в работу</button>
          </div>
        ) : (
          <button className="btn btn-primary btn-wide" onClick={() => toggleWithFlow(t.id)}><Check size={20} strokeWidth={2.5} /> Сделано</button>
        )}

        {t.note && <p className="note"><Info size={18} />{t.note}</p>}

        {(t.key === 'book' || t.key === 'load_date') && (
          <button className="card nav-card mt" onClick={() => go(`/c/${c.id}/transport`)}>
            <Truck size={24} strokeWidth={1.75} className="nav-card-icon" />
            <span className="nav-card-text">
              <b>Транспортные данные</b>
              <span>{transportSummary(c.transport)}</span>
            </span>
            <ChevronRight size={20} className="chev" />
          </button>
        )}

        <div className="group mt">
          <label className={'group-row' + (over ? ' tone-overdue' : '')}>
            <CalendarDays size={20} className="row-icon" /><span className="row-label">Срок</span>
            <DateField value={due} onChange={(v) => setTaskDue(t.id, v)} label="Срок" placeholder={t.etaOffset != null ? 'Ждём ETA' : 'Без срока'} clearable={t.etaOffset == null} />
          </label>
          {etaRule && (
            <div className="group-row group-row-note">
              {t.etaOffset != null
                ? <span className="muted">Срок: ETA − {-tpl!.etaOffset!} дн.</span>
                : <><span className="muted">Срок задан вручную</span><button className="text-btn" onClick={() => restoreEtaRule(t.id)}>Считать от ETA</button></>}
            </div>
          )}
          <label className="group-row">
            <Layers size={20} className="row-icon" /><span className="row-label">Этап</span>
            <select className="inline-select" value={t.stage} onChange={(e) => moveTask(t.id, e.target.value as StageId)}>
              {STAGES.map((st) => <option key={st.id} value={st.id}>{st.title}</option>)}
            </select>
          </label>
        </div>

        <Comments type="task" id={t.id} title="Комментарии" placeholder="Добавить комментарий…" />

        {t.history.length > 0 && (
          <section className="section">
            <h2 className="section-title">История выполнения</h2>
            <ul className="card history">
              {[...t.history].reverse().map((h, i) => (
                <li key={i}><span className="muted">{fmtDateTime(h.at)}</span><span>{h.to ? 'Отмечено «Сделано»' : 'Возвращено в работу'}</span></li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
