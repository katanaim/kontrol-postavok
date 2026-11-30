import { useSyncExternalStore } from 'react';
import { produce, type Draft } from 'immer';
import { TEMPLATE, templateFor, templateIndex, stageIndex, type Flags, type StageId, type TemplateTask } from './template';
import { addDays, today } from './dates';
import { defaultColorFor, COLORS, AUTO_COLORS, DEFAULT_REMIND_TIME, type ColorKey } from './colors';
import { KEYS, readKey, writeKey, removeKey, onExternalChange, onPersistError, persistMode } from './persist';

export type Currency = 'USD' | 'RUB' | 'CNY' | 'EUR';
export type Money = { amount: number | null; cur: Currency };
export type Transport = { etd: string | null; eta: string | null; loadDate: string | null; freight: Money; rail: Money };

export type Container = {
  id: string; number: string; name: string; createdAt: number; pos: number;
  archived: boolean; deletedAt: number | null; transport: Transport;
  color?: ColorKey | null; // нет — цвет по умолчанию (defaultColorFor)
};

export type Order = {
  id: string; containerId: string; name: string;
  novelties: boolean; chz: boolean; atk: boolean;
  placedAt: string | null; readyAt: string | null;
  amount: number | null; discount: boolean; advance: number | null; deposit: number | null;
  balance?: number | null; balanceDate?: string | null; // сумма и плановая дата оплаты баланса
  status: 'active' | 'done'; doneAt: number | null; createdAt: number; pos: number; deletedAt: number | null;
};

export type TaskChange = { at: number; from: boolean; to: boolean };
export type Task = {
  id: string; orderId: string; key: string | null; title: string;
  kind: 'standard' | 'conditional' | 'custom'; stage: StageId; pos: number;
  due: string | null; etaOffset: number | null; note: string;
  done: boolean; doneAt: number | null; history: TaskChange[];
  createdAt: number; deletedAt: number | null;
  time?: string | null;    // 'HH:MM' — время напоминания; нет — DEFAULT_REMIND_TIME
  color?: ColorKey | null; // нет — цвет контейнера
  noteEdited?: boolean;    // описание (note) изменено вручную — подсказка шаблона его больше не заменяет
};

export type Comment = { id: string; targetType: 'container' | 'order' | 'task'; targetId: string; text: string; createdAt: number; editedAt: number | null; deletedAt?: number | null };
export type TransportField = 'etd' | 'eta' | 'loadDate' | 'freight' | 'rail';
export type TransportChange = { id: string; containerId: string; field: TransportField; from: string; to: string; at: number };

export type State = {
  version: 1;
  containers: Container[]; orders: Order[]; tasks: Task[];
  comments: Comment[]; transportHistory: TransportChange[];
  notified: Record<string, string>; // ключ напоминания -> дата последней отправки
  lastBackup: string | null;
};

const empty = (): State => ({ version: 1, containers: [], orders: [], tasks: [], comments: [], transportHistory: [], notified: {}, lastBackup: null });

// Данные на устройстве — через persist.ts (IndexedDB, загруженная до запуска интерфейса; в тестах и
// старых браузерах — localStorage). Формат и ключ прежние, поэтому старые сохранения читаются как есть.
function load(): State {
  try {
    const saved = readKey<Partial<State>>(KEYS.state);
    if (saved && typeof saved === 'object') return { ...empty(), ...saved };
  } catch { /* повреждённые данные — начинаем с резервной копии вручную */ }
  return empty();
}

let state: State = load();
// Режим хранилища, из которого прочитаны данные. Если модуль загрузили раньше, чем подключилась IndexedDB,
// перечитываем данные перед первой записью — иначе пустое состояние затёрло бы сохранённое.
let loadedFrom = persistMode();
function ensureLoaded() {
  if (persistMode() === loadedFrom) return;
  loadedFrom = persistMode();
  state = load();
}

const listeners = new Set<() => void>();
let savedAt = 0;
const savedListeners = new Set<() => void>();

const FULL_TEXT = 'Не удалось сохранить изменения: на устройстве закончилось место.';
let fullShown = false;
function storageFull() {
  if (fullShown) return;
  fullShown = true;
  alert(FULL_TEXT);
}
onPersistError(storageFull);

/** silent — служебная запись (напоминания, отметка о копии): без «Сохранено». */
function persist(silent = false) {
  try {
    writeKey(KEYS.state, state);
    if (persistMode() === 'localstorage') fullShown = false; // место снова есть — при следующей ошибке предупредим опять
    if (!silent) { savedAt = Date.now(); savedListeners.forEach((l) => l()); }
  } catch {
    storageFull();
  }
}

// Подписчики на изменения, сделанные на этом устройстве (синхронизация отправляет их на сервер).
const changeListeners = new Set<() => void>();
export const onLocalChange = (l: () => void) => { changeListeners.add(l); return () => { changeListeners.delete(l); }; };

function set(fn: (d: Draft<State>) => void, silent = false) {
  ensureLoaded();
  const next = produce(state, fn);
  if (next === state) return; // ничего не изменилось — не сохраняем и не показываем «Сохранено»
  state = next;
  persist(silent);
  listeners.forEach((l) => l());
  changeListeners.forEach((l) => l());
}

/** Данные пришли с сервера: заменить без отметки «изменено здесь». */
export function applyRemote(data: State) {
  state = { ...empty(), ...data };
  loadedFrom = persistMode();
  persist(true);
  listeners.forEach((l) => l());
}

/** Очистка устройства при выходе. Только по явному выходу из приложения. */
export function wipeLocal() {
  state = empty();
  loadedFrom = persistMode();
  removeKey(KEYS.state);
  removeKey(KEYS.backups);
  listeners.forEach((l) => l());
}

// Изменения из другой вкладки этого же браузера подхватываются сразу.
onExternalChange(KEYS.state, () => {
  state = load();
  loadedFrom = persistMode();
  listeners.forEach((l) => l());
});

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const useStore = () => useSyncExternalStore(subscribe, () => state);
export const getState = () => state;
export const useSavedAt = () => useSyncExternalStore((l) => { savedListeners.add(l); return () => savedListeners.delete(l); }, () => savedAt);

const uid = () => crypto.randomUUID();

// ---------- Резервные копии ----------

export type Backup = { at: number; reason: string; data: State };

export function listBackups(): Backup[] {
  try {
    const list = readKey<Backup[]>(KEYS.backups);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

// Копии на устройстве — последние 5 (подробная история — на сервере, 30 дней).
let backupHook: ((reason: string, data: State) => void) | null = null;
export const setBackupHook = (fn: typeof backupHook) => { backupHook = fn; };

export function backup(reason: string, data?: State) {
  ensureLoaded();
  const copy = data ?? state;
  const list = [{ at: Date.now(), reason, data: copy }, ...listBackups()]; // новый массив: прочитанный не меняем
  for (const n of [5, 2, 1]) {
    // В IndexedDB места хватает на все 5; в localStorage при нехватке храним меньше.
    try { writeKey(KEYS.backups, list.slice(0, n)); break; } catch { /* нет места — храним меньше */ }
  }
  backupHook?.(reason, copy);
}

export function dailyBackup() {
  ensureLoaded();
  if (state.lastBackup === today()) return;
  backup('Ежедневная копия');
  set((d) => { d.lastBackup = today(); }, true);
}

export function restoreData(data: State, reason = 'Перед восстановлением') {
  backup(reason);
  state = { ...empty(), ...data };
  loadedFrom = persistMode();
  persist();
  listeners.forEach((l) => l());
  changeListeners.forEach((l) => l());
}

// ---------- Вычисления ----------

export const flagsOf = (o: Pick<Order, 'novelties' | 'chz' | 'atk'>): Flags => ({ novelties: o.novelties, chz: o.chz, atk: o.chz && o.atk });

export function dueOf(t: Task, s: State = state): string | null {
  if (t.etaOffset == null) return t.due;
  const order = s.orders.find((o) => o.id === t.orderId);
  const c = order && s.containers.find((x) => x.id === order.containerId);
  return c?.transport.eta ? addDays(c.transport.eta, t.etaOffset) : null;
}

export const taskSort = (a: Task, b: Task) => stageIndex(a.stage) - stageIndex(b.stage) || a.pos - b.pos;

export const orderTasks = (s: State, orderId: string) =>
  s.tasks.filter((t) => t.orderId === orderId && !t.deletedAt).sort(taskSort);

export const liveOrders = (s: State, containerId: string) =>
  s.orders.filter((o) => o.containerId === containerId && !o.deletedAt).sort((a, b) => a.pos - b.pos);

export type OrderState = { kind: 'task'; task: Task } | { kind: 'allDone' } | { kind: 'done' };

export function currentOf(s: State, o: Order): OrderState {
  if (o.status === 'done') return { kind: 'done' };
  const next = orderTasks(s, o.id).find((t) => !t.done);
  return next ? { kind: 'task', task: next } : { kind: 'allDone' };
}

export const isOverdue = (t: Task, s: State = state) => { const d = dueOf(t, s); return !t.done && !!d && d < today(); };
export const isToday = (t: Task, s: State = state) => !t.done && dueOf(t, s) === today();

// Задача "живая", если её заказ и контейнер не удалены, не архивированы, заказ не завершён.
export function isLive(s: State, t: Task) {
  if (t.deletedAt) return false;
  const o = s.orders.find((x) => x.id === t.orderId);
  if (!o || o.deletedAt || o.status === 'done') return false;
  const c = s.containers.find((x) => x.id === o.containerId);
  return !!c && !c.deletedAt && !c.archived;
}

// ---------- Контейнеры ----------

const emptyTransport = (): Transport => ({ etd: null, eta: null, loadDate: null, freight: { amount: null, cur: 'USD' }, rail: { amount: null, cur: 'RUB' } });

export function addContainer(number: string, name: string) {
  const id = uid();
  set((d) => {
    const pos = Math.max(0, ...d.containers.map((c) => c.pos)) + 1;
    const used = new Set(d.containers.filter((c) => !c.deletedAt && !c.archived).map((c) => containerColor(c as Container)));
    const color = AUTO_COLORS.find((c) => !used.has(c.key))?.key ?? AUTO_COLORS[d.containers.length % AUTO_COLORS.length].key;
    d.containers.push({ id, number, name, createdAt: Date.now(), pos, archived: false, deletedAt: null, transport: emptyTransport(), color });
  });
  return id;
}

export function updateContainer(id: string, patch: Partial<Pick<Container, 'number' | 'name'>>) {
  set((d) => { Object.assign(d.containers.find((c) => c.id === id)!, patch); });
}

export function reorderContainers(ids: string[]) {
  set((d) => { ids.forEach((id, i) => { const c = d.containers.find((x) => x.id === id); if (c) c.pos = i; }); });
}

export function setArchived(id: string, archived: boolean) {
  set((d) => { d.containers.find((c) => c.id === id)!.archived = archived; });
}

export function deleteContainer(id: string) {
  backup('Перед удалением контейнера');
  set((d) => { d.containers.find((c) => c.id === id)!.deletedAt = Date.now(); });
}

const curSign: Record<Currency, string> = { USD: '$', RUB: '₽', CNY: '¥', EUR: '€' };
export const moneyText = (m: Money) => (m.amount == null ? '—' : `${new Intl.NumberFormat('ru-RU').format(m.amount)} ${curSign[m.cur]}`);

export function setTransport<K extends TransportField>(id: string, field: K, value: Transport[K]) {
  set((d) => {
    const c = d.containers.find((x) => x.id === id)!;
    const prev = c.transport[field];
    const text = (v: unknown) => (v == null ? '—' : typeof v === 'string' ? v : moneyText(v as Money));
    if (JSON.stringify(prev) === JSON.stringify(value)) return;
    d.transportHistory.push({ id: uid(), containerId: id, field, from: text(prev), to: text(value), at: Date.now() });
    (c.transport as Transport)[field] = value;
  });
}

// ---------- Заказы ----------

export type OrderInput = Omit<Order, 'id' | 'containerId' | 'status' | 'doneAt' | 'createdAt' | 'pos' | 'deletedAt'>;

function taskFromTemplate(orderId: string, t: TemplateTask, f: Flags, pos: number): Task {
  return {
    id: uid(), orderId, key: t.key, title: t.title, kind: t.when ? 'conditional' : 'standard',
    stage: t.stage, pos, due: null, etaOffset: t.etaOffset ?? null, note: t.note?.(f) ?? '',
    done: false, doneAt: null, history: [], createdAt: Date.now(), deletedAt: null,
  };
}

export function addOrder(containerId: string, input: OrderInput, comment: string) {
  const id = uid();
  set((d) => {
    const pos = Math.max(0, ...d.orders.filter((o) => o.containerId === containerId).map((o) => o.pos)) + 1;
    d.orders.push({ ...input, atk: input.chz && input.atk, id, containerId, status: 'active', doneAt: null, createdAt: Date.now(), pos, deletedAt: null });
    const f = flagsOf(input);
    templateFor(f).forEach((t, i) => d.tasks.push(taskFromTemplate(id, t, f, i)));
    if (input.balanceDate) syncBalanceTask(d, id, input.balanceDate);
    if (comment.trim()) d.comments.push({ id: uid(), targetType: 'order', targetId: id, text: comment.trim(), createdAt: Date.now(), editedAt: null });
  });
  return id;
}

// Что изменится в чек-листе при смене «Новинки / Честный знак / АТК».
export function planFlags(orderId: string, f: Flags) {
  const tasks = state.tasks.filter((t) => t.orderId === orderId && !t.deletedAt);
  const want = new Set(templateFor(f).map((t) => t.key));
  const have = new Set(tasks.map((t) => t.key));
  return {
    add: TEMPLATE.filter((t) => want.has(t.key) && !have.has(t.key)),
    remove: tasks.filter((t) => t.key && !want.has(t.key)),
  };
}

/**
 * Куда встаёт задача шаблона, добавленная в уже существующий заказ: сразу после ближайшей предыдущей
 * по шаблону задачи, которая есть в заказе, — там, где она стоит сейчас (этап и место могли поменять).
 * Если эта задача — последняя в предыдущем этапе и стоит в нём, новая открывает свой этап, как в новом заказе.
 * Если предыдущих нет — перед ближайшей следующей по шаблону.
 */
function placeInOrder(d: Draft<State>, orderId: string, t: TemplateTask): { stage: StageId; pos: number } {
  const live = d.tasks.filter((x) => x.orderId === orderId && !x.deletedAt);
  const byKey = new Map(live.filter((x) => x.key).map((x) => [x.key!, x]));
  // Порядок этапа как на экране: по позиции, при равных — по порядку хранения.
  const stageList = (stage: StageId) => live.filter((x) => x.stage === stage).sort((a, b) => a.pos - b.pos);
  const renumber = (list: Draft<Task>[]) => list.forEach((x, k) => { x.pos = k; });
  const ti = templateIndex(t.key);

  let anchor: Draft<Task> | undefined;
  for (let i = ti - 1; i >= 0 && !anchor; i--) anchor = byKey.get(TEMPLATE[i].key);
  if (anchor) {
    const anchorTpl = TEMPLATE[templateIndex(anchor.key!)];
    if (anchorTpl.stage !== t.stage && anchor.stage === anchorTpl.stage) {
      // Первая задача своего этапа (например, «Запросить коносамент» после «Контейнер вышел»).
      const list = stageList(t.stage);
      return { stage: t.stage, pos: list.length ? list[0].pos - 1 : 0 };
    }
    const list = stageList(anchor.stage);
    const i = list.indexOf(anchor);
    const next = list[i + 1];
    if (!next) return { stage: anchor.stage, pos: anchor.pos + 1 };
    if (next.pos > anchor.pos) return { stage: anchor.stage, pos: (anchor.pos + next.pos) / 2 };
    renumber(list); // одинаковые позиции — сначала нумеруем этап по порядку
    return { stage: anchor.stage, pos: i + 0.5 };
  }

  let after: Draft<Task> | undefined;
  for (let i = ti + 1; i < TEMPLATE.length && !after; i++) after = byKey.get(TEMPLATE[i].key);
  if (after) {
    const list = stageList(after.stage);
    const i = list.indexOf(after);
    const prev = list[i - 1];
    if (!prev) return { stage: after.stage, pos: after.pos - 1 };
    if (prev.pos < after.pos) return { stage: after.stage, pos: (prev.pos + after.pos) / 2 };
    renumber(list);
    return { stage: after.stage, pos: i - 0.5 };
  }

  const list = stageList(t.stage);
  return { stage: t.stage, pos: list.length ? list[list.length - 1].pos + 1 : 0 };
}

// ---------- Возврат завершённого заказа в работу ----------

export type ReopenNotice = { orderId: string; containerUnarchived: boolean };
let reopenNotice: ReopenNotice | null = null;

/**
 * Что вернула в работу последняя отметка задачи (toggleTask) или правка заказа (updateOrder):
 * завершённый заказ снова активен, а его контейнер, если был в архиве, возвращён из архива.
 * Читается один раз; null — ничего не возвращалось.
 */
export function takeReopenNotice(): ReopenNotice | null {
  const r = reopenNotice;
  reopenNotice = null;
  return r;
}

function reopenOrder(d: Draft<State>, orderId: string) {
  const o = d.orders.find((x) => x.id === orderId);
  if (!o || o.status !== 'done') return;
  o.status = 'active';
  o.doneAt = null;
  const c = d.containers.find((x) => x.id === o.containerId);
  const unarchive = !!c && c.archived;
  if (c && unarchive) c.archived = false;
  reopenNotice = { orderId, containerUnarchived: unarchive };
}

export function updateOrder(id: string, input: OrderInput, removeTasks: boolean) {
  reopenNotice = null;
  set((d) => {
    const o = d.orders.find((x) => x.id === id)!;
    const prevBalanceDate = o.balanceDate ?? null;
    Object.assign(o, input, { atk: input.chz && input.atk });
    if ((o.balanceDate ?? null) !== prevBalanceDate) syncBalanceTask(d, id, o.balanceDate ?? null);
    const f = flagsOf(o);
    const live = d.tasks.filter((t) => t.orderId === id && !t.deletedAt);
    const want = new Set(templateFor(f).map((t) => t.key));
    const have = new Set(live.map((t) => t.key));
    let addedUndone = false;
    // Добавляем недостающие условные задачи рядом с соседями по шаблону (см. placeInOrder).
    for (const t of TEMPLATE) {
      if (!want.has(t.key) || have.has(t.key)) continue;
      // Если задача ранее убиралась из-за параметров — возвращаем её же, с историей.
      const old = d.tasks.filter((x) => x.orderId === id && x.key === t.key && x.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!)[0];
      if (old) {
        old.deletedAt = null;
        live.push(old);
        if (!old.done) addedUndone = true;
        continue;
      }
      const { stage, pos } = placeInOrder(d, id, t);
      const task = { ...taskFromTemplate(id, t, f, pos), stage };
      d.tasks.push(task);
      live.push(task as Draft<Task>);
      addedUndone = true;
    }
    // Обновляем подсказки, зависящие от параметров.
    for (const t of live) {
      const tpl = TEMPLATE.find((x) => x.key === t.key);
      if (tpl?.note && !t.noteEdited) t.note = tpl.note(f); // описание, изменённое вручную, не трогаем
    }
    if (removeTasks) {
      for (const t of live) if (t.key && !want.has(t.key)) t.deletedAt = Date.now();
    }
    // В завершённом заказе появились невыполненные задачи — заказ снова в работе.
    if (addedUndone) reopenOrder(d, id);
  });
}

export function setOrderStatus(id: string, status: 'active' | 'done') {
  set((d) => { const o = d.orders.find((x) => x.id === id)!; o.status = status; o.doneAt = status === 'done' ? Date.now() : null; });
}

export function deleteOrder(id: string) {
  set((d) => { d.orders.find((x) => x.id === id)!.deletedAt = Date.now(); });
}

// ---------- Задачи ----------

/** Переключает статус. Возвращает true, если после этого все задачи заказа выполнены. */
export function toggleTask(id: string): boolean {
  let allDone = false;
  reopenNotice = null;
  set((d) => {
    const t = d.tasks.find((x) => x.id === id)!;
    const now = Date.now();
    t.history.push({ at: now, from: t.done, to: !t.done });
    t.done = !t.done;
    t.doneAt = t.done ? now : null;
    if (!t.done) {
      d.notified[`task:${t.id}`] = '';
      reopenOrder(d, t.orderId); // задача снова в работе — и заказ тоже (иначе она не напомнит о себе)
    }
    const rest = d.tasks.filter((x) => x.orderId === t.orderId && !x.deletedAt);
    allDone = t.done && rest.every((x) => x.done);
  });
  return allDone;
}

export function setTaskDue(id: string, due: string | null) {
  set((d) => {
    const t = d.tasks.find((x) => x.id === id)!;
    t.due = due; t.etaOffset = null;
    d.notified[`task:${id}`] = ''; // старое напоминание отменено, новое — по новой дате
    if (t.key === 'balance') { const o = d.orders.find((x) => x.id === t.orderId); if (o) o.balanceDate = due; }
  });
}

/** Дата оплаты баланса в заказе = срок задачи «Оплатили ли баланс?» (одно значение в двух местах). */
function syncBalanceTask(d: Draft<State>, orderId: string, date: string | null) {
  const t = d.tasks.find((x) => x.orderId === orderId && x.key === 'balance' && !x.deletedAt);
  if (!t) return;
  t.due = date; t.etaOffset = null;
  d.notified[`task:${t.id}`] = '';
}

export function setTaskTime(id: string, time: string | null) {
  set((d) => {
    const t = d.tasks.find((x) => x.id === id)!;
    t.time = time || null;
    d.notified[`task:${id}`] = ''; // напомнить в новое время
  });
}

export function setTaskColor(id: string, color: ColorKey | null) {
  set((d) => { d.tasks.find((x) => x.id === id)!.color = color; });
}

export function setContainerColor(id: string, color: ColorKey) {
  set((d) => { d.containers.find((x) => x.id === id)!.color = color; });
}

/** Время напоминания задачи. */
export const remindTimeOf = (t: Task) => t.time || DEFAULT_REMIND_TIME;

/** Цвет контейнера (с цветом по умолчанию для старых данных). */
export const containerColor = (c: Container): ColorKey => c.color ?? defaultColorFor(c.id);

/** Цвет задачи: свой или цвет её контейнера. */
export function taskColor(s: State, t: Task): ColorKey {
  if (t.color) return t.color;
  const o = s.orders.find((x) => x.id === t.orderId);
  const c = o && s.containers.find((x) => x.id === o.containerId);
  return c ? containerColor(c) : COLORS[0].key;
}

export function restoreEtaRule(id: string) {
  set((d) => {
    const t = d.tasks.find((x) => x.id === id)!;
    const tpl = TEMPLATE.find((x) => x.key === t.key);
    if (tpl?.etaOffset != null) { t.etaOffset = tpl.etaOffset; t.due = null; }
  });
}

export function renameTask(id: string, title: string) {
  set((d) => { d.tasks.find((x) => x.id === id)!.title = title; });
}

export function moveTask(id: string, stage: StageId) {
  set((d) => {
    const t = d.tasks.find((x) => x.id === id)!;
    const max = Math.max(-1, ...d.tasks.filter((x) => x.orderId === t.orderId && x.stage === stage && !x.deletedAt).map((x) => x.pos));
    t.stage = stage; t.pos = max + 1;
  });
}

export function reorderStage(ids: string[]) {
  set((d) => { ids.forEach((id, i) => { const t = d.tasks.find((x) => x.id === id); if (t) t.pos = i; }); });
}

export function addCustomTask(orderId: string, title: string, stage: StageId, due: string | null, comment: string) {
  const id = uid();
  set((d) => {
    const max = Math.max(-1, ...d.tasks.filter((x) => x.orderId === orderId && x.stage === stage && !x.deletedAt).map((x) => x.pos));
    d.tasks.push({ id, orderId, key: null, title, kind: 'custom', stage, pos: max + 1, due, etaOffset: null, note: '', done: false, doneAt: null, history: [], createdAt: Date.now(), deletedAt: null });
    if (comment.trim()) d.comments.push({ id: uid(), targetType: 'task', targetId: id, text: comment.trim(), createdAt: Date.now(), editedAt: null });
  });
  return id;
}

export function deleteTask(id: string) {
  set((d) => { d.tasks.find((x) => x.id === id)!.deletedAt = Date.now(); });
}

// ---------- Комментарии ----------

/** Комментарии объекта без удалённых, по времени создания. */
export const liveComments = (s: State, type: Comment['targetType'], id: string) =>
  s.comments.filter((c) => c.targetType === type && c.targetId === id && !c.deletedAt).sort((a, b) => a.createdAt - b.createdAt);

export function addComment(targetType: Comment['targetType'], targetId: string, text: string) {
  set((d) => { d.comments.push({ id: uid(), targetType, targetId, text, createdAt: Date.now(), editedAt: null }); });
}
export function editComment(id: string, text: string) {
  set((d) => { const c = d.comments.find((x) => x.id === id)!; c.text = text; c.editedAt = Date.now(); });
}
/** Удаление в корзину: запись можно восстановить или удалить окончательно. */
export function removeComment(id: string) {
  set((d) => { const c = d.comments.find((x) => x.id === id); if (c) c.deletedAt = Date.now(); });
}

// ---------- Корзина ----------

export type TrashItem =
  | { type: 'container'; id: string; title: string; sub: string; at: number }
  | { type: 'order'; id: string; title: string; sub: string; at: number }
  | { type: 'task'; id: string; title: string; sub: string; at: number }
  | { type: 'comment'; id: string; title: string; sub: string; at: number };

const snippet = (text: string, max = 60) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
};

/** Где был комментарий: «Контейнер — заказ/задача»; null, если сам объект удалён. */
function commentPlace(s: State, cm: Comment): string | null {
  const cont = (id: string) => s.containers.find((c) => c.id === id && !c.deletedAt);
  const ord = (id: string) => s.orders.find((o) => o.id === id && !o.deletedAt);
  if (cm.targetType === 'container') return cont(cm.targetId)?.name ?? null;
  if (cm.targetType === 'order') {
    const o = ord(cm.targetId);
    const c = o && cont(o.containerId);
    return o && c ? `${c.name} — ${o.name}` : null;
  }
  const t = s.tasks.find((x) => x.id === cm.targetId && !x.deletedAt);
  const o = t && ord(t.orderId);
  const c = o && cont(o.containerId);
  return t && c ? `${c.name} — ${t.title}` : null;
}

export function trashItems(s: State): TrashItem[] {
  const items: TrashItem[] = [];
  const cName = (id: string) => s.containers.find((c) => c.id === id)?.name ?? '';
  for (const c of s.containers) if (c.deletedAt) {
    const n = s.orders.filter((o) => o.containerId === c.id && !o.deletedAt).length;
    items.push({ type: 'container', id: c.id, title: c.name, sub: `Контейнер · заказов: ${n}`, at: c.deletedAt });
  }
  for (const o of s.orders) if (o.deletedAt) {
    const c = s.containers.find((x) => x.id === o.containerId);
    if (c && !c.deletedAt) items.push({ type: 'order', id: o.id, title: o.name, sub: `Заказ в «${c.name}»`, at: o.deletedAt });
  }
  for (const t of s.tasks) if (t.deletedAt) {
    const o = s.orders.find((x) => x.id === t.orderId);
    const c = o && s.containers.find((x) => x.id === o.containerId);
    if (o && c && !o.deletedAt && !c.deletedAt) items.push({ type: 'task', id: t.id, title: t.title, sub: `Задача · ${cName(o.containerId)} — ${o.name}`, at: t.deletedAt });
  }
  for (const cm of s.comments) if (cm.deletedAt) {
    const place = commentPlace(s, cm);
    if (place) items.push({ type: 'comment', id: cm.id, title: snippet(cm.text), sub: `Комментарий · ${place}`, at: cm.deletedAt });
  }
  return items.sort((a, b) => b.at - a.at);
}

export function restoreItem(it: TrashItem) {
  set((d) => {
    const list: { id: string; deletedAt?: number | null }[] =
      it.type === 'container' ? d.containers : it.type === 'order' ? d.orders : it.type === 'task' ? d.tasks : d.comments;
    const x = list.find((y) => y.id === it.id);
    if (x) x.deletedAt = null;
  });
}

export function purgeItem(it: TrashItem) {
  backup('Перед окончательным удалением');
  set((d) => {
    let orderIds: string[] = [];
    let taskIds: string[] = [];
    if (it.type === 'container') {
      orderIds = d.orders.filter((o) => o.containerId === it.id).map((o) => o.id);
      d.containers = d.containers.filter((c) => c.id !== it.id);
      d.transportHistory = d.transportHistory.filter((h) => h.containerId !== it.id);
    }
    if (it.type === 'comment') { d.comments = d.comments.filter((c) => c.id !== it.id); return; }
    if (it.type === 'order') orderIds = [it.id];
    taskIds = d.tasks.filter((t) => orderIds.includes(t.orderId)).map((t) => t.id);
    if (it.type === 'task') taskIds = [it.id];
    d.orders = d.orders.filter((o) => !orderIds.includes(o.id));
    d.tasks = d.tasks.filter((t) => !taskIds.includes(t.id));
    const gone = new Set([it.id, ...orderIds, ...taskIds]);
    d.comments = d.comments.filter((c) => !gone.has(c.targetId));
  });
}

/** Отметка «напоминание отправлено» — служебная: сохраняется и уходит на сервер, но без «Сохранено». */
export function markNotified(key: string) {
  set((d) => { d.notified[key] = today(); }, true);
}

// ---------- Для экранов: цвет нового контейнера, дата оплаты баланса ----------

/** Цвет, который получит новый контейнер (первый не занятый действующими контейнерами), — как в addContainer. */
export function nextContainerColor(s: State): ColorKey {
  const used = new Set(s.containers.filter((c) => !c.deletedAt && !c.archived).map((c) => containerColor(c)));
  return AUTO_COLORS.find((c) => !used.has(c.key))?.key ?? AUTO_COLORS[s.containers.length % AUTO_COLORS.length].key;
}

/** Дата оплаты баланса: из заказа, а у старых заказов без этого поля — срок задачи «Оплатили ли баланс?». */
export function balanceDateOf(s: State, o: Order): string | null {
  if (o.balanceDate !== undefined) return o.balanceDate ?? null;
  const t = s.tasks.find((x) => x.orderId === o.id && x.key === 'balance' && !x.deletedAt);
  return t ? dueOf(t, s) : null;
}

/** Описание задачи (только этой задачи этого заказа; шаблон не меняется). */
export function setTaskNote(id: string, note: string) {
  set((d) => {
    const t = d.tasks.find((x) => x.id === id);
    if (!t || t.note === note) return;
    t.note = note;
    t.noteEdited = true;
  });
}
