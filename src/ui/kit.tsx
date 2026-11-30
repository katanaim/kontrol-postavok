import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ChevronLeft, Check, X } from 'lucide-react';
import { back } from '../router';
import { useSavedAt } from '../store';
import { fmtDate, fmtMoney, parseMoney } from '../dates';

// ---------- Шапка ----------

export function TopBar({ title, backTo, right, large }: { title?: string; backTo?: string; right?: ReactNode; large?: boolean }) {
  if (large) return (
    <header className="topbar topbar-large">
      <h1 className="large-title">{title}</h1>
      {right}
    </header>
  );
  return (
    <header className={'topbar' + (large ? ' topbar-large' : '')}>
      <div className="topbar-row">
        {backTo != null ? (
          <button className="icon-btn" aria-label="Назад" onClick={() => back(backTo)}><ChevronLeft size={26} strokeWidth={2} /></button>
        ) : <span className="icon-btn-space" />}
        {!large && <h1 className="topbar-title">{title}</h1>}
        <div className="topbar-right">{right ?? <span className="icon-btn-space" />}</div>
      </div>
      {large && <h1 className="large-title">{title}</h1>}
    </header>
  );
}

// ---------- Модальное окно в стиле iOS-sheet ----------

export function Sheet({ open, title, onCancel, onDone, doneLabel = 'Готово', doneDisabled, children }: {
  open: boolean; title: string; onCancel: () => void; onDone: () => void; doneLabel?: string; doneDisabled?: boolean; children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [open, onCancel]);
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-bar">
          <button className="text-btn" onClick={onCancel}>Отмена</button>
          <h2>{title}</h2>
          <button className="text-btn text-btn-strong" disabled={doneDisabled} onClick={onDone}>{doneLabel}</button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

// ---------- Диалог подтверждения (вызывается как функция) ----------

type Ask = { title: string; text?: string; ok: string; cancel?: string; danger?: boolean; resolve: (v: boolean) => void };
let current: Ask | null = null;
const askListeners = new Set<() => void>();
const emit = () => askListeners.forEach((l) => l());

export function ask(opts: Omit<Ask, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => { current = { ...opts, resolve }; emit(); });
}

export function DialogHost() {
  const a = useSyncExternalStore((l) => { askListeners.add(l); return () => askListeners.delete(l); }, () => current);
  if (!a) return null;
  const close = (v: boolean) => { a.resolve(v); current = null; emit(); };
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
      <div className="dialog" role="alertdialog" aria-modal="true">
        <h2>{a.title}</h2>
        {a.text && <p>{a.text}</p>}
        <div className="dialog-actions">
          <button className="btn btn-quiet" onClick={() => close(false)}>{a.cancel ?? 'Отмена'}</button>
          <button className={'btn ' + (a.danger ? 'btn-danger' : 'btn-primary')} autoFocus onClick={() => close(true)}>{a.ok}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- Индикатор сохранения ----------

let toastMsg = { text: '', at: 0 };
const toastListeners = new Set<() => void>();
/** Короткое подтверждение внизу экрана. */
export function showToast(text: string) { toastMsg = { text, at: Date.now() }; toastListeners.forEach((l) => l()); }

export function SavedToast() {
  const savedAt = useSavedAt();
  const custom = useSyncExternalStore((l) => { toastListeners.add(l); return () => { toastListeners.delete(l); }; }, () => toastMsg);
  const [view, setView] = useState({ text: 'Сохранено', on: false, at: 0 });
  useEffect(() => { if (savedAt) setView({ text: 'Сохранено', on: true, at: savedAt }); }, [savedAt]);
  useEffect(() => { if (custom.at) setView({ text: custom.text, on: true, at: custom.at }); }, [custom]);
  useEffect(() => {
    if (!view.on) return;
    const t = setTimeout(() => setView((v) => ({ ...v, on: false })), 1400);
    return () => clearTimeout(t);
  }, [view.at, view.on]);
  return <div className={'saved-toast' + (view.on ? ' is-on' : '')} aria-live="polite"><Check size={14} strokeWidth={2.5} /> {view.text}</div>;
}

// ---------- Поля ----------

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={'switch' + (checked ? ' is-on' : '')} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Check1({ done, overdue, onClick, label }: { done: boolean; overdue?: boolean; onClick: () => void; label: string }) {
  return (
    <button type="button" className={'check' + (done ? ' is-done' : '') + (overdue ? ' is-overdue' : '')} aria-label={label} aria-pressed={done}
      onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {done && <Check size={15} strokeWidth={3} />}
    </button>
  );
}

/** Строка с датой: нажатие открывает системный выбор даты. */
export function DateField({ value, onChange, placeholder = 'Не указана', clearable = true }: { value: string | null; onChange: (v: string | null) => void; placeholder?: string; clearable?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className="date-field">
      <span className={value ? '' : 'muted'}>{value ? fmtDate(value) : placeholder}</span>
      <input ref={ref} type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} aria-label={placeholder}
        onClick={(e) => {
          // В браузерах на компьютере и iPad клик по полю даты сам календарь не открывает.
          const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
          try { el.showPicker?.(); } catch { /* уже открыт или не поддерживается */ }
        }} />
      {clearable && value && (
        <button type="button" className="clear-btn" aria-label="Очистить дату" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(null); }}><X size={14} /></button>
      )}
    </span>
  );
}

export function MoneyInput({ value, onChange, placeholder = '0' }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string }) {
  const [text, setText] = useState(fmtMoney(value));
  useEffect(() => { setText(fmtMoney(value)); }, [value]);
  return (
    <input className="inline-input num" inputMode="decimal" placeholder={placeholder} value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { const n = parseMoney(text); onChange(n); setText(fmtMoney(n)); }} />
  );
}

export function Empty({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {text && <p className="empty-text">{text}</p>}
      {action}
    </div>
  );
}
