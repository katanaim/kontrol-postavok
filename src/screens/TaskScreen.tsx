import { useEffect, useState } from 'react';
import { CalendarDays, Layers, Trash2, Check, RotateCcw, Info } from 'lucide-react';
import { useStore, dueOf, isOverdue, setTaskDue, moveTask, renameTask, deleteTask, restoreEtaRule } from '../store';
import { STAGES, TEMPLATE, type StageId } from '../template';
import { TopBar, Empty, DateField, ask } from '../ui/kit';
import { Menu } from '../ui/Menu';
import { Comments } from '../ui/Comments';
import { toggleWithFlow } from './flows';
import { fmtDateTime } from '../dates';
import { back } from '../router';

export function TaskScreen({ id }: { id: string }) {
  const s = useStore();
  const t = s.tasks.find((x) => x.id === id);
  const [title, setTitle] = useState(t?.title ?? '');
  useEffect(() => { setTitle(t?.title ?? ''); }, [t?.title]);
  if (!t || t.deletedAt) return <div className="screen"><TopBar backTo="/" /><Empty title="Задача не найдена" text="Возможно, она в корзине." /></div>;
  const o = s.orders.find((x) => x.id === t.orderId)!;
  const c = s.containers.find((x) => x.id === o.containerId)!;
  const due = dueOf(t, s);
  const over = isOverdue(t, s);
  const tpl = TEMPLATE.find((x) => x.key === t.key);
  const etaRule = tpl?.etaOffset != null;

  return (
    <div className="screen">
      <TopBar backTo={`/o/${o.id}`} title="Задача" right={t.kind === 'custom' ? (
        <Menu items={[{ label: 'Удалить задачу', icon: <Trash2 size={18} />, danger: true, onClick: async () => {
          if (await ask({ title: 'Удалить задачу?', text: 'Задача переместится в корзину вместе с комментариями.', ok: 'Удалить', danger: true })) { deleteTask(t.id); back(`/o/${o.id}`); }
        } }]} />
      ) : undefined} />
      <div className="content">
        <p className="subtitle">{c.name} — {o.name}</p>
        {t.kind === 'custom' ? (
          <textarea className="task-title-input" rows={1} value={title} onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { const v = title.trim(); if (v && v !== t.title) renameTask(t.id, v); else setTitle(t.title); }} />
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

        <div className="group mt">
          <label className={'group-row' + (over ? ' tone-overdue' : '')}>
            <CalendarDays size={20} className="row-icon" /><span className="row-label">Срок</span>
            <DateField value={due} onChange={(v) => setTaskDue(t.id, v)} placeholder={t.etaOffset != null ? 'Ждём ETA' : 'Без срока'} clearable={t.etaOffset == null} />
          </label>
          {etaRule && (
            <div className="group-row group-row-note">
              {t.etaOffset != null
                ? <span className="muted">Считается автоматически: ETA контейнера − {-tpl!.etaOffset!} дн.</span>
                : <><span className="muted">Срок задан вручную.</span><button className="text-btn" onClick={() => restoreEtaRule(t.id)}>Считать от ETA</button></>}
            </div>
          )}
          <label className="group-row">
            <Layers size={20} className="row-icon" /><span className="row-label">Этап</span>
            <select className="inline-select" value={t.stage} onChange={(e) => moveTask(t.id, e.target.value as StageId)}>
              {STAGES.map((st) => <option key={st.id} value={st.id}>{st.title}</option>)}
            </select>
          </label>
        </div>
        {!due && t.etaOffset == null && <p className="hint">Без срока задача не попадает в центр задач и не присылает напоминаний.</p>}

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
