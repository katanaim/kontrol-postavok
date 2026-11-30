import { useSyncExternalStore } from 'react';
import { produce, type Draft } from 'immer';
import { TEMPLATE, templateFor, templateIndex, stageIndex, type Flags, type StageId, type TemplateTask } from './template';
import { addDays, today } from './dates';

export type Currency = 'USD' | 'RUB' | 'CNY' | 'EUR';
export type Money = { amount: number | null; cur: Currency };
export type Transport = { etd: string | null; eta: string | null; loadDate: string | null; freight: Money; rail: Money };

export type Container = {
  id: string; number: string; name: string; createdAt: number; pos: number;
  archived: boolean; deletedAt: number | null; transport: Transport;
};

export type Order = {
  id: string; containerId: string; name: string;
  novelties: boolean; chz: boolean; atk: boolean;
  placedAt: string | null; readyAt: string | null;
  amount: number | null; discount: boolean; advance: number | null; deposit: number | null;
  status: 'active' | 'done'; doneAt: number | null; createdAt: number; pos: number; deletedAt: number | null;
};

export type TaskChange = { at: number; from: boolean; to: boolean };
export type Task = {
  id: string; orderId: string; key: string | null; title: string;
  kind: 'standard' | 'conditional' | 'custom'; stage: StageId; pos: number;
  due: string | null; etaOffset: number | null; note: string;
  done: boolean; doneAt: number | null; history: TaskChange[];
  createdAt: number; deletedAt: number | null;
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

const KEY = 'kontrol-postavok:v1';
const BACKUPS = 'kontrol-postavok:backups';

const empty = (): State => ({ version: 1, containers: [], orders: [], tasks: [], comments: [], transportHistory: [], notified: {}, lastBackup: null });

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...empty(), ...JSON.parse(raw) };
  } catch { /* повреждённые данные — начинаем с резервной копии вручную */ }
  return empty();
}

let state: State = load();
const listeners = new Set<() => void>();
let savedAt = 0;
const savedListeners = new Set<() => void>();

function persist(silent = false) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    if (!silent) { savedAt = Date.now(); savedListeners.forEach((l) => l()); }
  } catch (e) {
    alert('Не удалось сохранить изменения: на устройстве закончилось место.');
  }
}

// Подписчики на изменения, сделанные на этом устройстве (синхронизация отправляет их на сервер).
const changeListeners = new Set<() => void>();
export const onLocalChange = (l: () => void) => { changeListeners.add(l); return () => { changeListeners.delete(l); }; };

function set(fn: (d: Draft<State>) => void) {
  state = produce(state, fn);
  persist();
  listeners.forEach((l) => l());
  changeListeners.forEach((l) => l());
}

/** Данные пришли с сервера: заменить без отметки «изменено здесь». */
export function applyRemote(data: State) {
  state = { ...empty(), ...data };
  persist(true);
  listeners.forEach((l) => l());
}

/** Очистка устройства при выходе. */
export function wipeLocal() {
  state = empty();
  try { localStorage.removeItem(KEY); localStorage.removeItem(BACKUPS); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

// Изменения из другой вкладки этого же браузера подхватываются сразу.
window.addEventListener('storage', (e) => {
  if (e.key === KEY) { state = load(); listeners.forEach((l) => l()); }
});

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
export const useStore = () => useSyncExternalStore(subscribe, () => state);
export const getState = () => state;
export const useSavedAt = () => useSyncExternalStore((l) => { savedListeners.add(l); return () => savedListeners.delete(l); }, () => savedAt);

const uid = () => crypto.randomUUID();

// ---------- Резервные копии ----------

export type Backup = { at: number; reason: string; data: State };

export function listBackups(): Backup[] {
  try { return JSON.parse(localStorage.getItem(BACKUPS) || '[]'); } catch { return []; }
}

// Копии на устройстве — последние 5 (подробная история — на сервере, 30 дней).
let backupHook: ((reason: string, data: State) => void) | null = null;
export const setBackupHook = (fn: typeof backupHook) => { backupHook = fn; };

export function backup(reason: string, data: State = state) {
  const list = listBackups();
  list.unshift({ at: Date.now(), reason, data });
  for (const n of [5, 2, 1]) {
    try { localStorage.setItem(BACKUPS, JSON.stringify(list.slice(0, n))); break; } catch { /* нет места — храним меньше */ }
  }
  backupHook?.(reason, data);
}

export function dailyBackup() {
  if (state.lastBackup === today()) return;
  backup('Ежедневная копия');
  set((d) => { d.lastBackup = today(); });
}

export function restoreData(data: State, reason = 'Перед восстановлением') {
  backup(reason);
  state = { ...empty(), ...data };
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
    d.containers.push({ id, number, name, createdAt: Date.now(), pos, archived: false, deletedAt: null, transport: emptyTransport() });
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

export function updateOrder(id: string, input: OrderInput, removeTasks: boolean) {
  set((d) => {
    const o = d.orders.find((x) => x.id === id)!;
    Object.assign(o, input, { atk: input.chz && input.atk });
    const f = flagsOf(o);
    const live = d.tasks.filter((t) => t.orderId === id && !t.deletedAt);
    const want = new Set(templateFor(f).map((t) => t.key));
    const have = new Set(live.map((t) => t.key));
    // Добавляем недостающие условные задачи на их место в шаблоне.
    for (const t of TEMPLATE) {
      if (!want.has(t.key) || have.has(t.key)) continue;
      // Если задача ранее убиралась из-за параметров — возвращаем её же, с историей.
      const old = d.tasks.filter((x) => x.orderId === id && x.key === t.key && x.deletedAt).sort((a, b) => b.deletedAt! - a.deletedAt!)[0];
      if (old) { old.deletedAt = null; live.push(old); continue; }
      const ti = templateIndex(t.key);
      const same = live.filter((x) => x.stage === t.stage && x.key);
      const before = same.filter((x) => templateIndex(x.key!) < ti).map((x) => x.pos);
      const after = same.filter((x) => templateIndex(x.key!) > ti).map((x) => x.pos);
      const lo = before.length ? Math.max(...before) : null;
      const hi = after.length ? Math.min(...after) : null;
      const pos = lo != null && hi != null ? (lo + hi) / 2 : lo != null ? lo + 1 : hi != null ? hi - 1 : 0;
      const task = taskFromTemplate(id, t, f, pos);
      d.tasks.push(task);
      live.push(task as Draft<Task>);
    }
    // Обновляем подсказки, зависящие от параметров.
    for (const t of live) {
      const tpl = TEMPLATE.find((x) => x.key === t.key);
      if (tpl?.note) t.note = tpl.note(f);
    }
    if (removeTasks) {
      for (const t of live) if (t.key && !want.has(t.key)) t.deletedAt = Date.now();
    }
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
  set((d) => {
    const t = d.tasks.find((x) => x.id === id)!;
    const now = Date.now();
    t.history.push({ at: now, from: t.done, to: !t.done });
    t.done = !t.done;
    t.doneAt = t.done ? now : null;
    if (!t.done) d.notified[`task:${t.id}`] = '';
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
  });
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
export function removeComment(id: string) {
  set((d) => { d.comments = d.comments.filter((x) => x.id !== id); });
}

// ---------- Корзина ----------

export type TrashItem =
  | { type: 'container'; id: string; title: string; sub: string; at: number }
  | { type: 'order'; id: string; title: string; sub: string; at: number }
  | { type: 'task'; id: string; title: string; sub: string; at: number };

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
  return items.sort((a, b) => b.at - a.at);
}

export function restoreItem(it: TrashItem) {
  set((d) => {
    const list = it.type === 'container' ? d.containers : it.type === 'order' ? d.orders : d.tasks;
    (list as { id: string; deletedAt: number | null }[]).find((x) => x.id === it.id)!.deletedAt = null;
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
    if (it.type === 'order') orderIds = [it.id];
    taskIds = d.tasks.filter((t) => orderIds.includes(t.orderId)).map((t) => t.id);
    if (it.type === 'task') taskIds = [it.id];
    d.orders = d.orders.filter((o) => !orderIds.includes(o.id));
    d.tasks = d.tasks.filter((t) => !taskIds.includes(t.id));
    const gone = new Set([it.id, ...orderIds, ...taskIds]);
    d.comments = d.comments.filter((c) => !gone.has(c.targetId));
  });
}

export function markNotified(key: string) {
  set((d) => { d.notified[key] = today(); });
}
