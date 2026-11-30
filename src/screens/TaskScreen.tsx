import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { AlignLeft, CalendarDays, Clock, Layers, Palette, Trash2, Check, RotateCcw, Truck, ChevronRight } from 'lucide-react';
import {
  useStore, getState, dueOf, isOverdue, setTaskDue, setTaskTime, setTaskColor, setTaskNote, containerColor, moveTask, renameTask,
  deleteTask, restoreEtaRule,
} from '../store';
import { STAGES, TEMPLATE, type StageId } from '../template';
import { DEFAULT_REMIND_TIME } from '../colors';
import { TopBar, Empty, DateField, TimeField, ask } from '../ui/kit';
import { ColorPicker } from '../ui/ColorPicker';
import { Menu } from '../ui/Menu';
import { Comments } from '../ui/Comments';
import { toggleWithFlow } from './flows';
import { fmtDateTime } from '../dates';
import { useToday } from '../ui/useToday';
import { transportSummary } from './ContainerScreen';
import { back, go } from '../router';

/**
 * Текст, который сохраняется сам: через ~0,6 с после ввода, при уходе с поля и при закрытии экрана или страницы.
 * stored — сохранённое значение: поменялось не отсюда — показываем новое (своё сохранённое не трогаем,
 * чтобы не съесть пробел или перенос строки в конце).
 */
function useAutosaveText(stored: string | undefined, save: (v: string) => void) {
  const [text, setText] = useState(stored ?? '');
  const ref = useRef(text);
  ref.current = text;
  const saveRef = useRef(save);
  saveRef.current = save;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commit = useRef(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    saveRef.current(ref.current);
  }).current;
  useEffect(() => {
    if (stored != null && stored !== ref.current.trim()) setText(stored);
  }, [stored]);
  useEffect(() => {
    const flush = () => { if (timer.current) commit(); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [commit]);
  const change = (v: string) => {
    setText(v);
    ref.current = v;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(commit, 600);
  };
  return { text, setText, change, commit, ref };
}

/** Высота поля по тексту (там, где браузер не умеет field-sizing: content). */
function useAutoGrow(ref: RefObject<HTMLTextAreaElement>, value: string) {
  const fit = useRef(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight}px`;
  }).current;
  useLayoutEffect(fit, [fit, value]);
  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fit]);
}

export function TaskScreen({ id }: { id: string }) {
  const s = useStore();
  useToday();
  const t = s.tasks.find((x) => x.id === id);
  const o = t ? s.orders.find((x) => x.id === t.orderId) : undefined;
  const c = o ? s.containers.find((x) => x.id === o.containerId) : undefined;

  // Название и описание любой задачи меняются только у этой задачи этого заказа (шаблон не трогаем).
  const live = () => getState().tasks.find((x) => x.id === id && !x.deletedAt);
  const title = useAutosaveText(t?.title, (v) => {
    const cur = live();
    const next = v.trim();
    if (cur && next && next !== cur.title) renameTask(id, next);
  });
  const note = useAutosaveText(t?.note, (v) => {
    const cur = live();
    const next = v.trim();
    if (cur && next !== cur.note) setTaskNote(id, next);
  });
  const titleEl = useRef<HTMLTextAreaElement>(null);
  const noteEl = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(titleEl, title.text);
  useAutoGrow(noteEl, note.text);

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
        <textarea ref={titleEl} className="task-title-input" rows={1} value={title.text} aria-label="Название задачи"
          onChange={(e) => title.change(e.target.value)}
          onBlur={() => { title.commit(); if (!title.ref.current.trim()) title.setText(t.title); }} />

        {t.done ? (
          <div className="status-done">
            <span className="status-done-text"><Check size={18} strokeWidth={2.5} />Сделано {t.doneAt ? fmtDateTime(t.doneAt) : ''}</span>
            <button className="btn btn-quiet sm" onClick={() => toggleWithFlow(t.id)}><RotateCcw size={16} /> Вернуть в работу</button>
          </div>
        ) : (
          <button className="btn btn-primary btn-wide" onClick={() => toggleWithFlow(t.id)}><Check size={20} strokeWidth={2.5} /> Сделано</button>
        )}

        <div className="group mt desc-group">
          <label className="group-row group-row-top">
            <AlignLeft size={20} className="row-icon" />
            <textarea ref={noteEl} className="inline-textarea desc-input" rows={1} value={note.text} placeholder="Добавить описание" aria-label="Описание"
              onChange={(e) => note.change(e.target.value)} onBlur={() => note.commit()} />
          </label>
        </div>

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
          {due && (
            <label className="group-row">
              <Clock size={20} className="row-icon" /><span className="row-label">Время</span>
              <TimeField value={t.time ?? null} onChange={(v) => setTaskTime(t.id, v)} placeholder={DEFAULT_REMIND_TIME} label="Время" />
            </label>
          )}
          <label className="group-row">
            <Layers size={20} className="row-icon" /><span className="row-label">Этап</span>
            <select className="inline-select" value={t.stage} onChange={(e) => moveTask(t.id, e.target.value as StageId)}>
              {STAGES.map((st) => <option key={st.id} value={st.id}>{st.title}</option>)}
            </select>
          </label>
        </div>

        <div className="group color-group">
          <div className="color-head"><Palette size={20} className="row-icon" /><span className="row-label">Цвет</span></div>
          <ColorPicker value={t.color ?? null} onChange={(k) => setTaskColor(t.id, k)} inherit={containerColor(c)} />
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
