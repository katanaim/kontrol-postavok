import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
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

/**
 * dirty — в форме есть несохранённый ввод: «Отмена», тап мимо окна и Esc сначала спрашивают
 * «Не сохранять изменения?», чтобы случайное касание не стирало заполненную форму.
 */
export function Sheet({ open, title, onCancel, onDone, doneLabel = 'Готово', doneDisabled, dirty, children }: {
  open: boolean; title: string; onCancel: () => void; onDone: () => void; doneLabel?: string; doneDisabled?: boolean; dirty?: boolean; children: ReactNode;
}) {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  const tryCancel = useRef(async () => {
    if (dirtyRef.current && !(await ask({ title: 'Не сохранять изменения?', ok: 'Не сохранять', cancel: 'Вернуться', danger: true }))) return;
    cancelRef.current();
  }).current;

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !dialogOpen()) void tryCancel(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [open, tryCancel]);
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && void tryCancel()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-bar">
          <button className="text-btn" onClick={() => void tryCancel()}>Отмена</button>
          <h2>{title}</h2>
          <button className="text-btn text-btn-strong" disabled={doneDisabled} onClick={onDone}>{doneLabel}</button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

// ---------- Диалог подтверждения (вызывается как функция) ----------

type Ask = { title: string; text?: string; ok: string; cancel?: string; danger?: boolean; resolve: (v: boolean | null) => void };
const queue: Ask[] = [];
let current: Ask | null = null;
const askListeners = new Set<() => void>();
const emit = () => askListeners.forEach((l) => l());
const showNext = () => { current = queue.shift() ?? null; emit(); };
const dialogOpen = () => current !== null;

/**
 * Окно подтверждения. Возвращает true — основная кнопка, false — вторая кнопка,
 * null — окно закрыли (Esc или тап мимо). Окна идут по очереди: новое не затирает открытое.
 */
export function ask(opts: Omit<Ask, 'resolve'>): Promise<boolean | null> {
  return new Promise((resolve) => {
    queue.push({ ...opts, resolve });
    if (!current) showNext();
  });
}

export function DialogHost() {
  const a = useSyncExternalStore((l) => { askListeners.add(l); return () => { askListeners.delete(l); }; }, () => current);
  useEffect(() => {
    if (!a) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      a.resolve(null);
      showNext();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [a]);
  if (!a) return null;
  const close = (v: boolean | null) => { a.resolve(v); showNext(); };
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title">{a.title}</h2>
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

/** color — цвет кольца невыполненной задачи (просроченная остаётся красной, выполненная — зелёной). */
export function Check1({ done, overdue, onClick, label, color }: { done: boolean; overdue?: boolean; onClick: () => void; label: string; color?: string }) {
  return (
    <button type="button" className={'check' + (done ? ' is-done' : '') + (overdue ? ' is-overdue' : '')} aria-label={label} aria-pressed={done}
      style={color ? ({ '--ring': color } as CSSProperties) : undefined}
      onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {done && <Check size={15} strokeWidth={3} />}
    </button>
  );
}

// Телефон: системный выбор даты открывается сам по касанию поля — не вмешиваемся.
const isPhone = () => {
  try { return matchMedia('(hover: none) and (pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600; } catch { return false; }
};

/** Открыть системный выбор даты (компьютер, планшет): прозрачное поле само по клику его не открывает. */
function openPicker(el: HTMLInputElement | null) {
  if (!el || isPhone()) return;
  const picker = el as HTMLInputElement & { showPicker?: () => void };
  if (typeof picker.showPicker !== 'function') return;
  try { picker.showPicker(); } catch { /* уже открыт или браузер не разрешил */ }
}

/** Ближайшая строка-группа: нажатие в любом месте строки работает как нажатие на поле. */
function useRowClick(ref: RefObject<HTMLElement>, onRow: (e: Event) => void) {
  const cb = useRef(onRow);
  cb.current = onRow;
  useEffect(() => {
    const row = ref.current?.closest('.group-row');
    if (!row) return;
    const on = (e: Event) => {
      const t = e.target as Element | null;
      if (t && t.closest('button, input, select, textarea, a')) return;
      cb.current(e);
    };
    row.addEventListener('click', on);
    return () => row.removeEventListener('click', on);
  }, [ref]);
}

/**
 * Строка с датой: нажатие на значение (и на всю строку) открывает системный выбор даты.
 * label — подпись поля для экранного диктора, если пустое значение показывает другой текст.
 */
/**
 * Нажатие на строку (подпись, значок, пустое место) открывает системный выбор. На телефоне строку-<label>
 * браузер сам переадресует в поле; на компьютере и планшете открываем сами, без второго срабатывания.
 */
function usePickerRow(ref: RefObject<HTMLInputElement>) {
  useRowClick(ref, (e) => {
    const el = ref.current;
    if (!el) return;
    if (isPhone()) { if (!el.closest('label')) el.focus(); return; }
    e.preventDefault();
    el.focus();
    openPicker(el);
  });
}

export function DateField({ value, onChange, placeholder = 'Не указана', clearable = true, label }: {
  value: string | null; onChange: (v: string | null) => void; placeholder?: string; clearable?: boolean; label?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  usePickerRow(ref);
  return (
    <span className="date-field">
      <span className={'date-value' + (value ? '' : ' muted')}>{value ? fmtDate(value) : placeholder}</span>
      <input ref={ref} type="date" value={value ?? ''} aria-label={label ?? placeholder}
        onClick={(e) => openPicker(e.currentTarget)}
        onChange={(e) => onChange(e.target.value || null)} />
      {clearable && value && (
        <button type="button" className="clear-btn" aria-label="Очистить дату" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(null); }}><X size={14} /></button>
      )}
    </span>
  );
}

/**
 * Строка со временем ('ЧЧ:ММ'): пустое значение показывает placeholder (время по умолчанию) серым.
 * Как и у даты, нажатие на строку открывает системный выбор времени.
 */
export function TimeField({ value, onChange, placeholder, label }: {
  value: string | null; onChange: (v: string | null) => void; placeholder: string; label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  usePickerRow(ref);
  return (
    <span className="date-field time-field">
      <span className={'time-value' + (value ? '' : ' muted')}>{value || placeholder}</span>
      <input ref={ref} type="time" value={value ?? ''} aria-label={label}
        onClick={(e) => openPicker(e.currentTarget)}
        onChange={(e) => onChange(e.target.value ? e.target.value.slice(0, 5) : null)} />
      {value && (
        <button type="button" className="clear-btn" aria-label="Очистить время" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onChange(null); }}><X size={14} /></button>
      )}
    </span>
  );
}

/**
 * Поле суммы. Сохраняет само: через ~0,6 с после ввода и при уходе с поля (и при закрытии страницы).
 * Непонятный ввод не стирает прежнюю сумму: поле подсвечивается, сохранённое значение остаётся.
 */
export function MoneyInput({ value, onChange, placeholder = '0' }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string }) {
  const [text, setText] = useState(fmtMoney(value));
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const committed = useRef(value);
  const textRef = useRef(text);
  textRef.current = text;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Сумма поменялась не отсюда (другое устройство, форма открыта заново) — показываем её.
  useEffect(() => {
    if (value === committed.current) return;
    committed.current = value;
    setText(fmtMoney(value));
    setBad(false);
  }, [value]);

  const commit = useRef((final: boolean) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const n = parseMoney(textRef.current);
    if (n === undefined) { setBad(true); return; }
    setBad(false);
    if (n !== committed.current) { committed.current = n; changeRef.current(n); }
    if (final) setText(fmtMoney(n));
  }).current;

  useEffect(() => {
    const flush = () => { if (timer.current) commit(false); };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, [commit]);

  useRowClick(ref, () => ref.current?.focus());

  return (
    <input ref={ref} className={'inline-input num' + (bad ? ' is-invalid' : '')} inputMode="decimal" placeholder={placeholder} value={text}
      aria-invalid={bad || undefined}
      onChange={(e) => {
        setText(e.target.value);
        textRef.current = e.target.value;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(false), 600);
      }}
      onBlur={() => commit(true)} />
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
