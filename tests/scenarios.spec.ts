/**
 * Приёмочные сценарии ТЗ (§22) и связанные требования — на настоящей логике приложения (Node + happy-dom).
 *
 * Ожидаемые наборы и порядок задач взяты из ТЗ (§7–§9). Где ТЗ говорит только «в логических местах
 * основного процесса» (§8), порядок взят из исходного брифа владельца (tz.txt), а НЕ из src/template.ts.
 * Учтено согласованное решение №7: «Пополнить счёт ЧЗ» и «Эмитировать коды» — в каждом заказе с ЧЗ,
 * «Добавить товар в национальный каталог» — только при ЧЗ + новинки.
 *
 * Запуск: npx vitest run tests/scenarios.spec.ts
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Диалог подтверждения: в тестах отвечаем сами и записываем вопросы.
vi.mock('../src/ui/kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/kit')>();
  return { ...actual, ask: vi.fn(async () => false) };
});

// Облако подменено сервером в памяти: одна строка app_state с номером версии, как в supabase/migrations.
// Экраны из Other.tsx подтягивают клиент Supabase, а синхронизация (сценарий 10) работает через него.
const fake = vi.hoisted(() => ({
  session: null as null | { user: { id: string } },
  server: null as null | { version: number; data: any },
  backups: [] as { reason: string; data: unknown }[],
}));

vi.mock('../src/cloud', () => {
  const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
  const appState = {
    select: (cols: string) => ({
      maybeSingle: async () => ({
        data: fake.server ? (cols.trim() === 'version' ? { version: fake.server.version } : copy(fake.server)) : null,
        error: null,
      }),
      single: async () => (fake.server
        ? { data: { data: copy(fake.server.data), version: fake.server.version }, error: null }
        : { data: null, error: { message: 'нет строки' } }),
    }),
    insert: async (row: { data: unknown; version: number }) => {
      if (fake.server) return { error: { code: '23505', message: 'duplicate key' } };
      fake.server = { version: row.version, data: copy(row.data) };
      return { error: null };
    },
    update: (patch: { data: unknown; version: number }) => ({
      eq: (_col: string, v: number) => ({
        select: async () => {
          if (!fake.server || fake.server.version !== v) return { data: [], error: null };
          fake.server = { version: patch.version, data: copy(patch.data) };
          return { data: [{ version: patch.version }], error: null };
        },
      }),
    }),
  };
  const appBackups = {
    insert: async (row: { reason: string; data: unknown }) => { fake.backups.push(copy(row)); return { error: null }; },
  };
  return {
    AUTH_KEY: 'test:auth',
    supabase: {
      auth: { getSession: async () => ({ data: { session: fake.session } }), signOut: async () => ({ error: null }) },
      from: (table: string) => (table === 'app_state' ? appState : appBackups),
      rpc: async () => ({ data: true, error: null }),
    },
    hasStoredSession: () => true,
    ownerExists: async () => true,
    authErrorText: () => '',
    createOwner: async () => undefined,
    signIn: async () => undefined,
    changePassword: async () => undefined,
  };
});

import * as kit from '../src/ui/kit';
import {
  addContainer, updateContainer, addOrder, updateOrder, planFlags, getState, wipeLocal, orderTasks, liveOrders,
  toggleTask, setTaskDue, restoreEtaRule, moveTask, reorderStage, addCustomTask, deleteTask, deleteOrder,
  deleteContainer, setTransport, setArchived, setOrderStatus, trashItems, restoreItem, purgeItem, reorderContainers,
  addComment, editComment, removeComment, dueOf, isOverdue, currentOf, listBackups, dailyBackup,
  type OrderInput, type Order, type Task, type State,
} from '../src/store';
import { centerData, TasksScreen } from '../src/screens/TasksScreen';
import { toggleWithFlow } from '../src/screens/flows';
import { orderLine, Home } from '../src/screens/Home';
import { OrderSheet, ContainerSheet } from '../src/screens/forms';
import { ContainerScreen } from '../src/screens/ContainerScreen';
import { TransportScreen } from '../src/screens/TransportScreen';
import { OrderScreen } from '../src/screens/OrderScreen';
import { TaskScreen } from '../src/screens/TaskScreen';
import { TrashScreen, ArchiveScreen } from '../src/screens/Other';
import { syncNow, forgetBase, hasUnsynced, startSync } from '../src/sync';
import { runReminders } from '../src/notify';
import { fmtDateTime, today } from '../src/dates';

const ask = vi.mocked(kit.ask);

// ---------- Названия задач из ТЗ ----------

const T = {
  natCatalog: 'Добавить товар в национальный каталог',
  erp: 'Завести заказ в 1С',
  prepay: 'Внести предоплату',
  pack: 'Согласовать упаковку / логотип / открытку',
  labels: 'Сделать этикетки',
  topup: 'Пополнить счёт «Честного знака»',
  emit: 'Эмитировать коды',
  design: 'Согласовать макет / дизайн',
  samplesOk: 'Согласовать образцы',
  confirmReady: 'Подтвердить ещё раз дату готовности',
  book: 'Забукировать судно',
  loadDate: 'Указать дату загрузки контейнера',
  photoReq: 'Запросить фотоотчёт по готовности',
  photoCheck: 'Проверить фотоотчёт',
  samplesSend: 'Отправить образцы',
  loadCheck: 'Проверить загрузку контейнера',
  invoice: 'Проверить упаковочный и финальный инвойс',
  gsheet: 'Обновила данные в Google-таблице?',
  erpUpd: 'Обновила данные в 1С?',
  novTask: 'Поставить задачу на новинки',
  balance: 'Оплатили ли баланс?',
  departed: 'Контейнер вышел',
  bl: 'Запросить коносамент',
  codesApply: 'Сделать нанесение кодов',
  atk: 'Сделать АТК',
  codesExport: 'Сделать выгрузку списка кодов для таможни',
  docsPack: 'Сделала пакет документов? УНК точно добавила?',
  tpCalc: 'Получить расчёт ТП',
  telex: 'Китаец прислал телекс?',
  gtd: 'ГТД выпущена',
  circulation: 'Ввод в оборот',
  atkDisband: 'Расформировать АТК',
} as const;

/** ТЗ §7 — стандартные задачи в базовом порядке. */
const BASE: string[] = [
  T.erp, T.prepay, T.pack, T.labels, T.confirmReady, T.book, T.loadDate, T.photoReq, T.photoCheck,
  T.loadCheck, T.invoice, T.gsheet, T.erpUpd, T.balance, T.departed, T.docsPack, T.tpCalc, T.telex, T.gtd,
];

/** ТЗ §8 — задачи по новинкам. */
const NOV: string[] = [T.design, T.samplesOk, T.samplesSend, T.novTask];

/**
 * Где стоят задачи по новинкам. ТЗ §8: «в логических местах… сохранить их приоритет»;
 * точные места — из брифа (tz.txt): после «Сделать этикетки» — макет/дизайн и образцы (до «Подтвердить ещё раз
 * дату готовности»); после «Проверить фотоотчёт» — отправить образцы; после «Обновила данные в 1С?» — задача на новинки.
 */
const NOV_CHAINS: string[][] = [
  [T.labels, T.design, T.samplesOk, T.confirmReady],
  [T.photoCheck, T.samplesSend, T.loadCheck],
  [T.erpUpd, T.novTask, T.balance],
];

/** ТЗ §7 + §9: основной процесс с веткой «Честного знака». */
function chzMain(atk: boolean, natCatalog: boolean): string[] {
  return [
    ...(natCatalog ? [T.natCatalog] : []), // §9.1 — до «Завести заказ в 1С»
    T.erp, T.prepay, T.pack, T.labels,
    T.topup, T.emit, // §9.2 — после «Сделать этикетки», рядом с ними
    T.confirmReady, T.book, T.loadDate, T.photoReq, T.photoCheck, T.loadCheck, T.invoice, T.gsheet, T.erpUpd,
    T.balance, T.departed,
    T.bl, T.codesApply, // §9.3 — после «Контейнер вышел»
    atk ? T.atk : T.codesExport, // §9.4; §9.5 — результат нужен для пакета документов → до него
    T.docsPack, T.tpCalc, T.telex, T.gtd,
    T.circulation, // §9.6 — после «ГТД выпущена»
    ...(atk ? [T.atkDisband] : []), // §9.6 — ввод через АТК, после чего расформировать АТК
  ];
}

type Flags = { novelties: boolean; chz: boolean; atk: boolean };
type Combo = { name: string; flags: Flags; set: string[]; chains: string[][] };

const COMBOS: Combo[] = [
  { name: 'без новинок и без «Честного знака»', flags: { novelties: false, chz: false, atk: false }, set: BASE, chains: [BASE] },
  { name: 'только новинки', flags: { novelties: true, chz: false, atk: false }, set: [...BASE, ...NOV], chains: [BASE, ...NOV_CHAINS] },
  { name: '«Честный знак» без новинок (АТК: нет)', flags: { novelties: false, chz: true, atk: false }, set: chzMain(false, false), chains: [chzMain(false, false)] },
  { name: '«Честный знак» + АТК (без новинок)', flags: { novelties: false, chz: true, atk: true }, set: chzMain(true, false), chains: [chzMain(true, false)] },
  { name: '«Честный знак» + новинки (АТК: нет)', flags: { novelties: true, chz: true, atk: false }, set: [...chzMain(false, true), ...NOV], chains: [chzMain(false, true), ...NOV_CHAINS] },
  { name: '«Честный знак» + новинки + АТК', flags: { novelties: true, chz: true, atk: true }, set: [...chzMain(true, true), ...NOV], chains: [chzMain(true, true), ...NOV_CHAINS] },
];

// ---------- Помощники ----------

const NO_DIFF = { лишние: [], нет: [], дубли: [] };
function setDiff(actual: string[], expected: string[]) {
  return {
    лишние: actual.filter((t) => !expected.includes(t)),
    нет: expected.filter((t) => !actual.includes(t)),
    дубли: actual.filter((t, i) => actual.indexOf(t) !== i),
  };
}

/**
 * Цепочка должна встречаться в списке в этом порядке (как подпоследовательность).
 * Для каждой задачи цепочки проверяются все предшествующие ей в цепочке. Возвращает нарушения.
 */
function orderViolations(actual: string[], chain: string[]): string[] {
  const out: string[] = [];
  const pos = chain.map((t) => actual.indexOf(t));
  for (let j = 1; j < chain.length; j++) {
    if (pos[j] < 0) continue; // отсутствие ловит проверка состава
    for (let i = j - 1; i >= 0; i--) {
      if (pos[i] >= 0 && pos[i] > pos[j]) {
        out.push(`«${chain[j]}» (№${pos[j] + 1}) должна идти после «${chain[i]}» (№${pos[i] + 1})`);
        break;
      }
    }
  }
  return out;
}

const setNow = (y: number, m: number, d: number, h = 12, mi = 0, s = 0) => vi.setSystemTime(new Date(y, m - 1, d, h, mi, s));
const ts = (y: number, m: number, d: number, h = 12, mi = 0, s = 0) => new Date(y, m - 1, d, h, mi, s).getTime();

function input(over: Partial<OrderInput> = {}): OrderInput {
  return { name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null, ...over };
}
function inputOf(o: Order): OrderInput {
  const { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit } = o;
  return { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit };
}
const order = (id: string) => getState().orders.find((o) => o.id === id)!;
const task = (id: string) => getState().tasks.find((t) => t.id === id)!;
const container = (id: string) => getState().containers.find((c) => c.id === id)!;
const titlesOf = (orderId: string) => orderTasks(getState(), orderId).map((t) => t.title);
function byTitle(orderId: string, title: string): Task {
  const t = orderTasks(getState(), orderId).find((x) => x.title === title);
  if (!t) throw new Error(`В заказе нет задачи «${title}»`);
  return t;
}
function newOrder(flags: Partial<OrderInput> = {}, name = 'Посуда') {
  const c = addContainer('MSCU 123456-7', '123 контейнер');
  return addOrder(c, input({ name, ...flags }), '');
}
const center = () => centerData(getState());
const ids = (list: { id: string }[]) => list.map((x) => x.id);
const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

// ---------- Уведомления: подменяем Notification и записываем отправленные ----------

type Sent = { title: string; body: string; tag: string };
const sent: Sent[] = [];
class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = async () => 'granted' as NotificationPermission;
  constructor(title: string, opts: NotificationOptions = {}) { sent.push({ title, body: opts.body ?? '', tag: opts.tag ?? '' }); }
}
const taskNotes = (taskId: string) => sent.filter((n) => n.tag === `task:${taskId}`);
const readyNotes = (orderId: string) => sent.filter((n) => n.tag.startsWith(`ready:${orderId}:`));

// ---------- Отрисовка экранов ----------

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let mounted: { root: Root; host: HTMLElement } | null = null;
async function unmount() {
  if (!mounted) return;
  const m = mounted;
  mounted = null;
  await act(async () => { m.root.unmount(); });
  m.host.remove();
}
async function render(el: ReactElement) {
  await unmount();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(el); });
  mounted = { root, host };
  return host;
}
async function settle() { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
async function click(el: Element | null | undefined, what = 'элемент') {
  if (!el) throw new Error(`Не найден ${what}`);
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
}
const buttonByText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
async function mutate(fn: () => void) { await act(async () => { fn(); }); }
/** Ввод значения в поле так, как это делает браузер (React видит событие input/change). */
async function setValue(el: Element | null | undefined, value: string, what = 'поле') {
  if (!el) throw new Error(`Не найдено ${what}`);
  const node = el as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function blur(el: Element | null | undefined) {
  if (!el) throw new Error('Не найдено поле');
  await act(async () => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 4000) {
  const start = performance.now();
  while (!cond()) {
    if (performance.now() - start > ms) throw new Error('не дождались условия');
    await sleep(25);
  }
}

beforeAll(() => { vi.stubGlobal('Notification', FakeNotification); });

beforeEach(() => {
  wipeLocal();
  sent.length = 0;
  ask.mockReset();
  ask.mockResolvedValue(false);
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow(2026, 12, 1, 12, 0);
  location.hash = '';
});

afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

// =====================================================================================

describe('Сценарий 1. Создание контейнера', () => {
  it('контейнер получает номер и название, транспортные поля есть и пусты', () => {
    const c = addContainer('MSCU 123456-7', '123 контейнер');
    const ct = container(c);
    expect(ct.number).toBe('MSCU 123456-7');
    expect(ct.name).toBe('123 контейнер');
    expect(ct.archived).toBe(false);
    expect(ct.deletedAt).toBeNull();
    expect(ct.transport.etd).toBeNull();
    expect(ct.transport.eta).toBeNull();
    expect(ct.transport.loadDate).toBeNull();
    expect(ct.transport.freight.amount).toBeNull();
    expect(ct.transport.rail.amount).toBeNull();
    expect(getState().transportHistory).toEqual([]);
    expect(liveOrders(getState(), c)).toEqual([]);
  });

  it('оба заказа отображаются внутри контейнера, у каждого свой чек-лист, параметры и комментарий', () => {
    const c = addContainer('MSCU 123456-7', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз', placedAt: '2026-11-20', readyAt: '2026-12-15', amount: 12000, discount: true, advance: 3000, deposit: 1200 }), 'Согласован депозит 10%');
    const b = addOrder(c, input({ name: 'Игрушки', chz: true }), '');
    const s = getState();
    expect(liveOrders(s, c).map((o) => o.name)).toEqual(['Синий глаз', 'Игрушки']);
    expect(order(a)).toMatchObject({
      containerId: c, status: 'active', novelties: false, chz: false,
      placedAt: '2026-11-20', readyAt: '2026-12-15', amount: 12000, discount: true, advance: 3000, deposit: 1200,
    });
    expect(s.comments.filter((x) => x.targetType === 'order' && x.targetId === a).map((x) => x.text)).toEqual(['Согласован депозит 10%']);
    expect(s.comments.filter((x) => x.targetId === b)).toEqual([]);
    const ta = orderTasks(s, a);
    const tb = orderTasks(s, b);
    expect(ta.length).toBeGreaterThan(0);
    expect(ta.every((t) => t.orderId === a)).toBe(true);
    expect(tb.every((t) => t.orderId === b)).toBe(true);
    expect(new Set([...ta, ...tb].map((t) => t.id)).size).toBe(ta.length + tb.length);
    // На главной/в контейнере у каждого заказа — своя текущая задача.
    expect(orderLine(s, order(a)).text).toBe(T.erp);
    expect(orderLine(s, order(b)).text).toBe(T.erp);
  });

  it('данные сохраняются на устройстве и читаются после перезапуска приложения', async () => {
    const c = addContainer('TGHU 765432-1', '112 контейнер');
    addOrder(c, input({ name: 'Посуда' }), 'заметка');
    vi.resetModules();
    const again = await import('../src/store');
    const s = again.getState();
    expect(s.containers.map((x) => [x.number, x.name])).toEqual([['TGHU 765432-1', '112 контейнер']]);
    expect(s.orders.map((x) => x.name)).toEqual(['Посуда']);
    expect(again.orderTasks(s, s.orders[0].id).map((t) => t.title)).toEqual(BASE);
    expect(s.comments.map((x) => x.text)).toEqual(['заметка']);
  });

  it('свои идентификаторы у контейнера, заказа и задачи; переименование не рвёт связи (§4.2, §20)', () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Синий глаз' }), 'коммент');
    const t = byTitle(o, T.labels);
    toggleTask(t.id);
    addComment('task', t.id, 'про этикетки');
    expect([c, o, t.id].every((id) => !['1', '123 контейнер', 'Синий глаз'].includes(id))).toBe(true);
    expect(new Set([c, o, t.id]).size).toBe(3);

    updateContainer(c, { name: 'Ноябрьский контейнер', number: '2' });
    updateOrder(o, { ...inputOf(order(o)), name: 'Текстиль' }, false);

    expect(container(c).name).toBe('Ноябрьский контейнер');
    expect(order(o)).toMatchObject({ name: 'Текстиль', containerId: c });
    expect(liveOrders(getState(), c).map((x) => x.id)).toEqual([o]);
    expect(titlesOf(o)).toEqual(BASE);
    expect(task(t.id)).toMatchObject({ done: true, orderId: o });
    expect(task(t.id).history).toHaveLength(1);
    expect(getState().comments.filter((x) => x.targetId === o || x.targetId === t.id).map((x) => x.text).sort())
      .toEqual(['коммент', 'про этикетки'].sort());
  });
});

// =====================================================================================

describe('Сценарий 2. Формирование чек-листа', () => {
  for (const cb of COMBOS) {
    it(`${cb.name}: правильный состав задач`, () => {
      const o = newOrder(cb.flags);
      expect(setDiff(titlesOf(o), cb.set)).toEqual(NO_DIFF);
    });

    it(`${cb.name}: задачи в нужной последовательности (ТЗ §7–§9, места новинок — из брифа)`, () => {
      const o = newOrder(cb.flags);
      const titles = titlesOf(o);
      expect(cb.chains.flatMap((ch) => orderViolations(titles, ch))).toEqual([]);
    });
  }

  it('условные задачи стоят внутри этапов основного процесса, а не отдельным списком (§6)', () => {
    const o = newOrder({ novelties: true, chz: true, atk: true });
    const list = orderTasks(getState(), o);
    const conditional = list.filter((t) => t.kind === 'conditional');
    expect(conditional.length).toBeGreaterThan(0);
    expect(list.filter((t) => t.kind === 'standard').map((t) => t.title).sort()).toEqual([...BASE].sort());
    const stagesOfStandard = new Set(list.filter((t) => t.kind === 'standard').map((t) => t.stage));
    for (const t of conditional) expect(stagesOfStandard.has(t.stage), `«${t.title}» в отдельном этапе ${t.stage}`).toBe(true);
  });

  it('ответ «АТК: да» без «Честного знака» не учитывается (§5.1)', () => {
    const o = newOrder({ chz: false, atk: true });
    expect(order(o).atk).toBe(false);
    expect(setDiff(titlesOf(o), BASE)).toEqual(NO_DIFF);
  });

  it('выгрузка кодов — с инструкцией «удалить скобки, оставить артикулы»; пакет документов напоминает о списке (§9.4–§9.5)', () => {
    const noAtk = newOrder({ chz: true, atk: false });
    const exp = byTitle(noAtk, T.codesExport);
    expect(exp.note).toMatch(/скобк/i);
    expect(exp.note).toMatch(/артикул/i);
    expect(byTitle(noAtk, T.docsPack).note).toMatch(/список кодов/i);

    const withAtk = newOrder({ chz: true, atk: true });
    expect(byTitle(withAtk, T.docsPack).note).toMatch(/АТК/);

    const plain = newOrder();
    expect(byTitle(plain, T.docsPack).note).not.toMatch(/АТК|список кодов/i);
  });

  it('ввод в оборот: с АТК — через АТК, затем расформировать; без АТК — по списку кодов (§9.6)', () => {
    const withAtk = newOrder({ chz: true, atk: true });
    expect(byTitle(withAtk, T.circulation).note).toMatch(/АТК/);
    expect(byTitle(withAtk, T.circulation).note).toMatch(/расформир/i);
    const noAtk = newOrder({ chz: true, atk: false });
    expect(byTitle(noAtk, T.circulation).note).toMatch(/списку кодов/i);
  });

  it('задачу АТК / выгрузки можно отметить выполненной и добавить к ней комментарий (§9.5)', () => {
    const o = newOrder({ chz: true, atk: true });
    const t = byTitle(o, T.atk);
    toggleTask(t.id);
    addComment('task', t.id, 'Список АТК приложен к пакету');
    expect(task(t.id).done).toBe(true);
    expect(getState().comments.filter((c) => c.targetType === 'task' && c.targetId === t.id).map((c) => c.text)).toEqual(['Список АТК приложен к пакету']);
  });

  it('при создании у задач нет сроков; сроки ТП и телекса ждут ETA (§7, §7.2)', () => {
    const o = newOrder({ novelties: true, chz: true });
    for (const t of orderTasks(getState(), o)) {
      expect(dueOf(t, getState()), t.title).toBeNull();
      expect(t.done).toBe(false);
    }
  });
});

// =====================================================================================

describe('Сценарий 3. Изменение порядка задач', () => {
  it('перестановка в одном заказе не меняет другой; новый заказ — по исходному шаблону', () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A' }), '');
    const b = addOrder(c, input({ name: 'B' }), '');
    expect(titlesOf(a)).toEqual(BASE);
    expect(titlesOf(b)).toEqual(BASE);

    // В заказе A: этап с этикетками — в обратном порядке, «ГТД выпущена» — в первый этап на первое место.
    const labelsStage = byTitle(a, T.labels).stage;
    const stageIds = orderTasks(getState(), a).filter((t) => t.stage === labelsStage).map((t) => t.id);
    reorderStage([...stageIds].reverse());
    const gtd = byTitle(a, T.gtd);
    const firstStage = orderTasks(getState(), a)[0].stage;
    moveTask(gtd.id, firstStage);
    const firstIds = orderTasks(getState(), a).filter((t) => t.stage === firstStage).map((t) => t.id);
    reorderStage([gtd.id, ...firstIds.filter((id) => id !== gtd.id)]);

    const changedA = titlesOf(a);
    expect(changedA[0]).toBe(T.gtd);
    expect(changedA.indexOf(T.confirmReady)).toBeLessThan(changedA.indexOf(T.labels));
    expect(changedA.indexOf(T.labels)).toBeLessThan(changedA.indexOf(T.pack));

    expect(titlesOf(b)).toEqual(BASE);
    const c3 = addOrder(c, input({ name: 'C' }), '');
    expect(titlesOf(c3)).toEqual(BASE);
    expect(titlesOf(a)).toEqual(changedA);

    // Текущая задача — первая невыполненная в порядке, установленном пользователем (§2.1).
    expect(orderLine(getState(), order(a)).text).toBe(T.gtd);
    expect(orderLine(getState(), order(b)).text).toBe(T.erp);
  });

  it('новый заказ с новинками и ЧЗ тоже собирается по исходному шаблону после перестановок в старом', () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A', novelties: true, chz: true }), '');
    const original = titlesOf(a);
    const list = orderTasks(getState(), a);
    for (const stage of new Set(list.map((t) => t.stage))) {
      reorderStage(list.filter((t) => t.stage === stage).map((t) => t.id).reverse());
    }
    expect(titlesOf(a)).not.toEqual(original);
    const b = addOrder(c, input({ name: 'B', novelties: true, chz: true }), '');
    expect(titlesOf(b)).toEqual(original);
  });

  it('перемещение задачи между этапами не меняет её статус и историю (§20)', () => {
    const o = newOrder();
    const t = byTitle(o, T.photoCheck);
    toggleTask(t.id);
    const before = clone(task(t.id));
    moveTask(t.id, 'extra');
    const after = task(t.id);
    expect(after.stage).toBe('extra');
    expect(after.id).toBe(before.id);
    expect(after.done).toBe(true);
    expect(after.doneAt).toBe(before.doneAt);
    expect(after.history).toEqual(before.history);
    expect(titlesOf(o).at(-1)).toBe(T.photoCheck);
  });
});

// =====================================================================================

describe('Сценарий 4. Выполнение и возврат задачи', () => {
  it('«Сделано» сохраняет дату и точное время; задача уходит из центра задач', () => {
    setNow(2026, 12, 10, 9, 0);
    const o = newOrder();
    const t = byTitle(o, T.labels);
    setTaskDue(t.id, '2026-12-10');
    expect(ids(center().todayList)).toContain(t.id);

    setNow(2026, 12, 10, 14, 35, 20);
    toggleTask(t.id);
    const x = task(t.id);
    expect(x.done).toBe(true);
    expect(x.doneAt).toBe(ts(2026, 12, 10, 14, 35, 20));
    expect(fmtDateTime(x.doneAt!)).toBe('10.12.2026 14:35');
    expect(x.history).toEqual([{ at: ts(2026, 12, 10, 14, 35, 20), from: false, to: true }]);
    expect(ids(center().todayList)).not.toContain(t.id);
    expect(ids(center().overdue)).not.toContain(t.id);
  });

  it('возврат в «Не сделано» сохраняет прежнюю историю и возвращает задачу в центр задач', () => {
    setNow(2026, 12, 10, 14, 35);
    const o = newOrder();
    const t = byTitle(o, T.labels);
    setTaskDue(t.id, '2026-12-10');
    toggleTask(t.id);
    setNow(2026, 12, 10, 16, 5);
    toggleTask(t.id);
    const x = task(t.id);
    expect(x.done).toBe(false);
    expect(x.history).toEqual([
      { at: ts(2026, 12, 10, 14, 35), from: false, to: true },
      { at: ts(2026, 12, 10, 16, 5), from: true, to: false },
    ]);
    expect(ids(center().todayList)).toContain(t.id);
    // Повторное выполнение дописывает историю, не стирая её.
    setNow(2026, 12, 11, 9, 0);
    toggleTask(t.id);
    expect(task(t.id).history).toHaveLength(3);
    expect(task(t.id).doneAt).toBe(ts(2026, 12, 11, 9, 0));
  });

  it('возврат восстанавливает напоминание: срок наступил — сразу, срок впереди — в день срока (§10.3, §14.5)', async () => {
    setNow(2026, 12, 10, 12, 0);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const now = byTitle(o, T.labels);
    const later = byTitle(o, T.pack);
    setTaskDue(now.id, '2026-12-10');
    setTaskDue(later.id, '2026-12-12');
    toggleTask(now.id);
    toggleTask(later.id);
    await runReminders();
    expect(taskNotes(now.id)).toEqual([]);

    toggleTask(now.id); // вернуть в работу
    await runReminders();
    expect(taskNotes(now.id).map((n) => n.title)).toEqual(['123 контейнер — Сделать этикетки']);

    // Была отправлена, выполнена и снова возвращена в тот же день — напоминание приходит снова.
    toggleTask(now.id);
    toggleTask(now.id);
    await runReminders();
    expect(taskNotes(now.id)).toHaveLength(2);

    toggleTask(later.id); // вернули заранее
    await runReminders();
    expect(taskNotes(later.id)).toEqual([]);
    setNow(2026, 12, 12, 11, 1);
    await runReminders();
    expect(taskNotes(later.id)).toHaveLength(1);
  });

  it('выполненная задача больше не напоминает (§14.5)', async () => {
    setNow(2026, 12, 10, 12);
    const o = newOrder();
    const t = byTitle(o, T.labels);
    setTaskDue(t.id, '2026-12-12');
    toggleTask(t.id);
    setNow(2026, 12, 12, 11, 0);
    await runReminders();
    setNow(2026, 12, 13, 11, 0);
    await runReminders();
    expect(taskNotes(t.id)).toEqual([]);
  });
});

// =====================================================================================

describe('Сценарий 5. Просроченные задачи', () => {
  it('задача со сроком в прошлом просрочена, остаётся на своём месте, видна в центре и исчезает после выполнения', () => {
    setNow(2026, 12, 10);
    const o = newOrder();
    const placesBefore = orderTasks(getState(), o).map((t) => [t.id, t.stage]);
    const t = byTitle(o, T.labels);
    setTaskDue(t.id, '2026-12-05');

    expect(isOverdue(task(t.id), getState())).toBe(true);
    expect(orderTasks(getState(), o).map((x) => [x.id, x.stage])).toEqual(placesBefore);
    expect(titlesOf(o)).toEqual(BASE);
    expect(orderLine(getState(), order(o)).text).toBe(T.erp); // просрочка не перескакивает в начало

    expect(ids(center().overdue)).toEqual([t.id]);
    expect(ids(center().todayList)).toEqual([]);

    toggleTask(t.id);
    expect(isOverdue(task(t.id), getState())).toBe(false);
    expect(ids(center().overdue)).toEqual([]);
    expect(orderTasks(getState(), o).map((x) => [x.id, x.stage])).toEqual(placesBefore);
  });

  it('задача «на сегодня» на следующий день становится просроченной и не двигается', () => {
    setNow(2026, 12, 10);
    const o = newOrder();
    const t = byTitle(o, T.photoCheck);
    setTaskDue(t.id, '2026-12-10');
    expect(ids(center().todayList)).toEqual([t.id]);
    setNow(2026, 12, 11, 8, 0);
    expect(ids(center().todayList)).toEqual([]);
    expect(ids(center().overdue)).toEqual([t.id]);
    expect(titlesOf(o)).toEqual(BASE);
  });

  it('центр задач: только просроченные и сегодняшние невыполненные задачи действующих заказов (§13.1)', () => {
    setNow(2026, 12, 10);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const over = byTitle(o, T.labels);
    const tod = byTitle(o, T.pack);
    const fut = byTitle(o, T.book);
    const doneT = byTitle(o, T.prepay);
    setTaskDue(over.id, '2026-12-01');
    setTaskDue(tod.id, '2026-12-10');
    setTaskDue(fut.id, '2026-12-11');
    setTaskDue(doneT.id, '2026-12-09');
    toggleTask(doneT.id);
    // задачи без срока (например, «Завести заказ в 1С») не показываются
    expect(ids(center().overdue)).toEqual([over.id]);
    expect(ids(center().todayList)).toEqual([tod.id]);

    const mk = (n: string) => { const cc = addContainer(n, n); const oo = addOrder(cc, input(), ''); setTaskDue(byTitle(oo, T.labels).id, '2026-12-01'); return { cc, oo }; };
    const finished = mk('завершённый заказ');
    const archived = mk('архивный');
    const deleted = mk('удалённый');
    const delOrder = mk('удалён заказ');
    setOrderStatus(finished.oo, 'done');
    setArchived(archived.cc, true);
    deleteContainer(deleted.cc);
    deleteOrder(delOrder.oo);
    expect(ids(center().overdue)).toEqual([over.id]);
  });
});

// =====================================================================================

describe('Сценарий 6. Изменение ETA', () => {
  it('«Получить расчёт ТП» = ETA − 3, «Китаец прислал телекс?» = ETA − 2; при смене ETA пересчитываются', () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const tp = byTitle(o, T.tpCalc);
    const tx = byTitle(o, T.telex);
    expect(dueOf(task(tp.id), getState())).toBeNull();
    expect(dueOf(task(tx.id), getState())).toBeNull();

    setTransport(c, 'eta', '2026-12-20');
    expect(dueOf(task(tp.id), getState())).toBe('2026-12-17');
    expect(dueOf(task(tx.id), getState())).toBe('2026-12-18');

    setTransport(c, 'eta', '2026-12-24');
    expect(dueOf(task(tp.id), getState())).toBe('2026-12-21');
    expect(dueOf(task(tx.id), getState())).toBe('2026-12-22');

    setTransport(c, 'eta', '2027-01-01'); // переход через месяц и год
    expect(dueOf(task(tp.id), getState())).toBe('2026-12-29');
    expect(dueOf(task(tx.id), getState())).toBe('2026-12-30');

    setTransport(c, 'eta', '2027-03-02'); // через конец февраля
    expect(dueOf(task(tp.id), getState())).toBe('2027-02-27');
    expect(dueOf(task(tx.id), getState())).toBe('2027-02-28');

    // Остальные задачи от ETA не зависят.
    expect(dueOf(byTitle(o, T.labels), getState())).toBeNull();
  });

  it('ETA контейнера считается для всех его заказов', () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A' }), '');
    const b = addOrder(c, input({ name: 'B', chz: true }), '');
    setTransport(c, 'eta', '2026-12-20');
    for (const o of [a, b]) {
      expect(dueOf(byTitle(o, T.tpCalc), getState())).toBe('2026-12-17');
      expect(dueOf(byTitle(o, T.telex), getState())).toBe('2026-12-18');
    }
    const other = addContainer('2', '112 контейнер');
    const x = addOrder(other, input(), '');
    expect(dueOf(byTitle(x, T.tpCalc), getState())).toBeNull();
  });

  it('уведомления по ТП и телексу переносятся вместе с ETA, по старым датам не приходят', async () => {
    setNow(2026, 12, 1, 12);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const tp = byTitle(o, T.tpCalc);
    const tx = byTitle(o, T.telex);
    setTransport(c, 'eta', '2026-12-20'); // ТП 17.12, телекс 18.12
    setTransport(c, 'eta', '2026-12-24'); // ТП 21.12, телекс 22.12
    setNow(2026, 12, 17, 11, 30);
    await runReminders();
    setNow(2026, 12, 18, 11, 30);
    await runReminders();
    expect(taskNotes(tp.id)).toEqual([]);
    expect(taskNotes(tx.id)).toEqual([]);
    setNow(2026, 12, 21, 11, 30);
    await runReminders();
    expect(taskNotes(tp.id).map((n) => n.title)).toEqual(['123 контейнер — Получить расчёт ТП']);
    expect(taskNotes(tx.id)).toEqual([]);
    setNow(2026, 12, 22, 11, 30);
    await runReminders();
    expect(taskNotes(tx.id).map((n) => n.title)).toEqual(['123 контейнер — Китаец прислал телекс?']);
  });

  it('если задача уже выполнена, изменение ETA не возвращает её в работу', () => {
    setNow(2026, 12, 10);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    setTransport(c, 'eta', '2026-12-20');
    const tp = byTitle(o, T.tpCalc);
    toggleTask(tp.id);
    const before = clone(task(tp.id));
    setTransport(c, 'eta', '2026-12-27');
    setTransport(c, 'eta', '2026-12-11'); // и даже если новый срок уже в прошлом
    const after = task(tp.id);
    expect(after.done).toBe(true);
    expect(after.doneAt).toBe(before.doneAt);
    expect(after.history).toEqual(before.history);
    expect(isOverdue(after, getState())).toBe(false);
    expect(ids(center().overdue)).not.toContain(tp.id);
    // А невыполненный телекс со сроком в прошлом стал просроченным.
    expect(ids(center().overdue)).toContain(byTitle(o, T.telex).id);
  });

  it('срок задачи от ETA можно задать вручную и вернуть расчёт от ETA', () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const tp = byTitle(o, T.tpCalc);
    setTransport(c, 'eta', '2026-12-20');
    setTaskDue(tp.id, '2026-12-15');
    expect(dueOf(task(tp.id), getState())).toBe('2026-12-15');
    setTransport(c, 'eta', '2026-12-24');
    expect(dueOf(task(tp.id), getState())).toBe('2026-12-15');
    restoreEtaRule(tp.id);
    expect(dueOf(task(tp.id), getState())).toBe('2026-12-21');
  });
});

// =====================================================================================

describe('Сценарий 7. Дата готовности заказа', () => {
  it('в день готовности есть отдельное напоминание, независимо от задачи «Подтвердить ещё раз дату готовности»', async () => {
    setNow(2026, 12, 1, 12);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда', readyAt: '2026-12-15' }), '');
    expect(center().readyToday).toEqual([]);
    await runReminders();
    expect(readyNotes(o)).toEqual([]);

    // Подтверждение готовности выполнено заранее — отдельное напоминание остаётся.
    toggleTask(byTitle(o, T.confirmReady).id);
    expect(task(byTitle(o, T.confirmReady).id).done).toBe(true);

    setNow(2026, 12, 15, 10, 30);
    expect(ids(center().readyToday)).toEqual([o]);
    await runReminders(); // раньше 11:00 — не отправляется
    expect(readyNotes(o)).toEqual([]);

    setNow(2026, 12, 15, 11, 0);
    await runReminders();
    expect(readyNotes(o)).toHaveLength(1);
    expect(readyNotes(o)[0].title).toBe('123 контейнер — Посуда');
    expect(readyNotes(o)[0].body).toMatch(/готовност/i);
    await runReminders(); // без повторов в тот же день
    expect(readyNotes(o)).toHaveLength(1);

    // И при невыполненной задаче подтверждения тоже есть.
    toggleTask(byTitle(o, T.confirmReady).id);
    expect(ids(center().readyToday)).toEqual([o]);
  });

  it('перенос даты готовности переносит напоминание', async () => {
    setNow(2026, 12, 1, 12);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда', readyAt: '2026-12-15' }), '');
    updateOrder(o, { ...inputOf(order(o)), readyAt: '2026-12-18' }, false);
    expect(order(o).readyAt).toBe('2026-12-18');

    setNow(2026, 12, 15, 11, 30);
    expect(center().readyToday).toEqual([]);
    await runReminders();
    expect(readyNotes(o)).toEqual([]);

    setNow(2026, 12, 18, 11, 30);
    expect(ids(center().readyToday)).toEqual([o]);
    await runReminders();
    expect(readyNotes(o)).toHaveLength(1);
  });

  it('у заказа с новинками напоминание о готовности напоминает получить образцы (§8)', async () => {
    setNow(2026, 12, 15, 11, 30);
    const c = addContainer('1', '123 контейнер');
    const nov = addOrder(c, input({ name: 'Новинки', novelties: true, readyAt: '2026-12-15' }), '');
    const plain = addOrder(c, input({ name: 'Обычный', readyAt: '2026-12-15' }), '');
    await runReminders();
    expect(readyNotes(nov)).toHaveLength(1);
    expect(readyNotes(nov)[0].body).toMatch(/образц/i);
    expect(readyNotes(plain)).toHaveLength(1);
    expect(readyNotes(plain)[0].body).not.toMatch(/образц/i);
  });

  it('напоминание о готовности не приходит по удалённому заказу или архивному контейнеру', async () => {
    setNow(2026, 12, 15, 11, 30);
    const c1 = addContainer('1', 'A');
    const o1 = addOrder(c1, input({ readyAt: '2026-12-15' }), '');
    const c2 = addContainer('2', 'B');
    const o2 = addOrder(c2, input({ readyAt: '2026-12-15' }), '');
    deleteOrder(o1);
    setArchived(c2, true);
    expect(center().readyToday).toEqual([]);
    await runReminders();
    expect([...readyNotes(o1), ...readyNotes(o2)]).toEqual([]);
  });
});

// =====================================================================================

describe('Сценарий 8. Транспортные данные', () => {
  it('поля сохраняются, валюты фрахта и ЖД независимы', () => {
    const c = addContainer('1', '123 контейнер');
    setTransport(c, 'etd', '2026-12-05');
    setTransport(c, 'eta', '2026-12-20');
    setTransport(c, 'loadDate', '2026-12-03');
    setTransport(c, 'freight', { amount: 4500, cur: 'USD' });
    setTransport(c, 'rail', { amount: 450000, cur: 'RUB' });
    const tr = () => container(c).transport;
    expect(tr()).toEqual({
      etd: '2026-12-05', eta: '2026-12-20', loadDate: '2026-12-03',
      freight: { amount: 4500, cur: 'USD' }, rail: { amount: 450000, cur: 'RUB' },
    });
    setTransport(c, 'freight', { amount: 4500, cur: 'CNY' });
    expect(tr().freight).toEqual({ amount: 4500, cur: 'CNY' });
    expect(tr().rail).toEqual({ amount: 450000, cur: 'RUB' });
    setTransport(c, 'rail', { amount: 450000, cur: 'EUR' });
    expect(tr().freight.cur).toBe('CNY');
    // Данные контейнера общие — у заказов транспортных полей нет.
    const o = addOrder(c, input(), '');
    expect(Object.keys(order(o))).not.toContain('transport');
  });

  it('история изменений ETA хранит прежнее и новое значение, дату и время', () => {
    setNow(2026, 12, 1, 10, 0);
    const c = addContainer('1', '123 контейнер');
    setTransport(c, 'eta', '2026-12-20');
    setNow(2026, 12, 12, 9, 30);
    setTransport(c, 'eta', '2026-12-24');
    setNow(2026, 12, 15, 16, 45);
    setTransport(c, 'eta', '2026-12-27');
    const hist = getState().transportHistory.filter((h) => h.containerId === c && h.field === 'eta');
    const first = hist.find((h) => h.to === '2026-12-24');
    const second = hist.find((h) => h.to === '2026-12-27');
    expect(first).toMatchObject({ from: '2026-12-20', to: '2026-12-24', at: ts(2026, 12, 12, 9, 30) });
    expect(second).toMatchObject({ from: '2026-12-24', to: '2026-12-27', at: ts(2026, 12, 15, 16, 45) });
    expect(fmtDateTime(second!.at)).toBe('15.12.2026 16:45');
  });

  it('история ведётся по всем пяти полям, суммы — с валютой; одинаковое значение не пишется; у каждого контейнера своя', () => {
    const c = addContainer('1', '123 контейнер');
    const other = addContainer('2', '112 контейнер');
    setTransport(c, 'etd', '2026-12-05');
    setTransport(c, 'etd', '2026-12-06');
    setTransport(c, 'eta', '2026-12-20');
    setTransport(c, 'eta', '2026-12-21');
    setTransport(c, 'loadDate', '2026-12-03');
    setTransport(c, 'loadDate', '2026-12-04');
    setTransport(c, 'freight', { amount: 4500, cur: 'USD' });
    setTransport(c, 'freight', { amount: 4700, cur: 'USD' });
    setTransport(c, 'rail', { amount: 450000, cur: 'RUB' });
    setTransport(c, 'rail', { amount: 450000, cur: 'RUB' }); // то же самое — без записи
    setTransport(other, 'eta', '2027-01-10');

    const hist = getState().transportHistory.filter((h) => h.containerId === c);
    expect(new Set(hist.map((h) => h.field))).toEqual(new Set(['etd', 'eta', 'loadDate', 'freight', 'rail']));
    expect(hist.filter((h) => h.field === 'rail')).toHaveLength(1);
    const fr = hist.filter((h) => h.field === 'freight').at(-1)!;
    expect(fr.from).toMatch(/4\s?500/);
    expect(fr.to).toMatch(/4\s?700/);
    expect(fr.from).toMatch(/\$|USD/);
    const rail = hist.find((h) => h.field === 'rail')!;
    expect(rail.to).toMatch(/450\s?000/);
    expect(rail.to).toMatch(/₽|RUB/);
    expect(getState().transportHistory.filter((h) => h.containerId === other).map((h) => h.field)).toEqual(['eta']);
  });
});

// =====================================================================================

describe('Сценарий 9. Корзина', () => {
  it('удалённый заказ — в корзине; восстановление возвращает его в исходный контейнер с задачами, статусами и комментариями', () => {
    setNow(2026, 12, 3, 10);
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз' }), 'заметка заказа');
    const b = addOrder(c, input({ name: 'Игрушки' }), '');
    const t = byTitle(a, T.labels);
    toggleTask(t.id);
    addComment('task', t.id, 'этикетки согласованы');
    setTaskDue(byTitle(a, T.pack).id, '2026-12-01'); // просрочена
    const snap = clone(orderTasks(getState(), a));

    setNow(2026, 12, 4, 10);
    deleteOrder(a);
    let s = getState();
    expect(liveOrders(s, c).map((o) => o.id)).toEqual([b]);
    expect(trashItems(s)).toEqual([expect.objectContaining({ type: 'order', id: a, title: 'Синий глаз' })]);
    expect(center().overdue).toEqual([]); // задачи удалённого заказа не напоминают о себе

    restoreItem(trashItems(s)[0]);
    s = getState();
    expect(trashItems(s)).toEqual([]);
    expect(order(a).containerId).toBe(c);
    expect(liveOrders(s, c).map((o) => o.id)).toEqual([a, b]);
    expect(clone(orderTasks(s, a))).toEqual(snap);
    expect(s.comments.filter((x) => x.targetId === a).map((x) => x.text)).toEqual(['заметка заказа']);
    expect(s.comments.filter((x) => x.targetId === t.id).map((x) => x.text)).toEqual(['этикетки согласованы']);
    expect(ids(center().overdue)).toEqual([byTitle(a, T.pack).id]);
  });

  it('удалённый контейнер уходит в корзину целиком и восстанавливается в исходном виде', () => {
    setNow(2026, 12, 3, 10);
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз', chz: true, readyAt: '2026-12-03' }), 'заметка заказа');
    const b = addOrder(c, input({ name: 'Игрушки' }), '');
    toggleTask(byTitle(a, T.erp).id);
    setTaskDue(byTitle(b, T.labels).id, '2026-12-01');
    addComment('container', c, 'заметка контейнера');
    addComment('task', byTitle(b, T.pack).id, 'коммент задачи');
    setTransport(c, 'eta', '2026-12-20');
    setTransport(c, 'eta', '2026-12-24');
    setTransport(c, 'freight', { amount: 4500, cur: 'USD' });
    const pick = () => { const s = getState(); return clone({ containers: s.containers, orders: s.orders, tasks: s.tasks, comments: s.comments, transportHistory: s.transportHistory }); };
    const before = pick();
    expect(center().overdue).toHaveLength(1);
    expect(center().readyToday).toHaveLength(1);

    deleteContainer(c);
    const s = getState();
    const items = trashItems(s);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'container', id: c, title: '123 контейнер' });
    expect(items[0].sub).toContain('2');
    expect(center()).toEqual({ overdue: [], todayList: [], readyToday: [] });

    restoreItem(items[0]);
    expect(pick()).toEqual(before);
    expect(trashItems(getState())).toEqual([]);
    expect(center().overdue).toHaveLength(1);
  });

  it('окончательное удаление: контейнер — со всем вложенным; заказ — с задачами и комментариями; задача — с комментариями', () => {
    const keep = addContainer('2', '112 контейнер');
    const keepOrder = addOrder(keep, input({ name: 'Посуда' }), 'остаётся');
    setTransport(keep, 'eta', '2026-12-20');

    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A' }), 'заметка A');
    addComment('container', c, 'заметка контейнера');
    addComment('task', byTitle(a, T.labels).id, 'коммент задачи');
    setTransport(c, 'eta', '2026-12-24');
    deleteContainer(c);
    purgeItem(trashItems(getState())[0]);
    let s = getState();
    expect(s.containers.map((x) => x.id)).toEqual([keep]);
    expect(s.orders.map((x) => x.id)).toEqual([keepOrder]);
    expect(s.tasks.every((t) => t.orderId === keepOrder)).toBe(true);
    expect(s.comments.map((x) => x.text)).toEqual(['остаётся']);
    expect(s.transportHistory.every((h) => h.containerId === keep)).toBe(true);
    expect(s.transportHistory).toHaveLength(1);

    const b = addOrder(keep, input({ name: 'B' }), 'заметка B');
    addComment('task', byTitle(b, T.pack).id, 'коммент B');
    deleteOrder(b);
    purgeItem(trashItems(getState())[0]);
    s = getState();
    expect(s.orders.map((x) => x.id)).toEqual([keepOrder]);
    expect(s.tasks.some((t) => t.orderId === b)).toBe(false);
    expect(s.comments.map((x) => x.text)).toEqual(['остаётся']);

    const x = addCustomTask(keepOrder, 'Своя задача', 'extra', null, 'коммент своей');
    deleteTask(x);
    expect(trashItems(getState())).toEqual([expect.objectContaining({ type: 'task', id: x })]);
    purgeItem(trashItems(getState())[0]);
    s = getState();
    expect(s.tasks.some((t) => t.id === x)).toBe(false);
    expect(s.comments.map((cm) => cm.text)).toEqual(['остаётся']);
    expect(trashItems(s)).toEqual([]);
  });

  it('без окончательного удаления данные в корзине хранятся сколько угодно (нет автоочистки)', () => {
    setNow(2026, 1, 1);
    const c = addContainer('1', '123 контейнер');
    deleteContainer(c);
    setNow(2027, 6, 1);
    addContainer('2', 'другой'); // любое действие спустя полгода
    expect(trashItems(getState()).map((i) => i.id)).toEqual([c]);
  });
});

// =====================================================================================

describe('Сценарий 11. Завершение заказа', () => {
  async function finishWithFlow(orderId: string) {
    const list = orderTasks(getState(), orderId).filter((t) => !t.done);
    for (const t of list.slice(0, -1)) toggleTask(t.id);
    await toggleWithFlow(list[list.length - 1].id);
    return list[list.length - 1].id;
  }

  it('toggleTask сообщает «всё выполнено» только на последней задаче; заказ сам не завершается', () => {
    const o = newOrder({ chz: true });
    const list = orderTasks(getState(), o);
    const results = list.map((t) => toggleTask(t.id));
    expect(results.slice(0, -1).every((r) => r === false)).toBe(true);
    expect(results.at(-1)).toBe(true);
    expect(order(o).status).toBe('active');
    expect(currentOf(getState(), order(o))).toEqual({ kind: 'allDone' });
    expect(orderLine(getState(), order(o)).text).toBe('Все задачи выполнены');
    expect(toggleTask(list[0].id)).toBe(false); // возврат в работу — не «всё выполнено»
  });

  it('предложение завершить: отказ оставляет заказ в работе, повтор с подтверждением даёт «Завершено»', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A' }), '');
    const b = addOrder(c, input({ name: 'B' }), '');

    ask.mockResolvedValueOnce(false);
    const last = await finishWithFlow(a);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toMatchObject({ title: 'Все задачи выполнены. Завершить заказ?', ok: 'Завершить заказ', cancel: 'Оставить в работе' });
    expect(order(a).status).toBe('active');
    expect(liveOrders(getState(), c).map((o) => o.id)).toEqual([a, b]);
    expect(orderLine(getState(), order(a)).text).toBe('Все задачи выполнены');

    await toggleWithFlow(last); // вернуть в работу — без вопросов
    expect(ask).toHaveBeenCalledTimes(1);
    ask.mockResolvedValueOnce(true);
    await toggleWithFlow(last); // снова всё выполнено — подтверждаем
    expect(ask).toHaveBeenCalledTimes(2); // B в работе — архив не предлагается
    expect(order(a).status).toBe('done');
    expect(order(a).doneAt).not.toBeNull();
    expect(orderLine(getState(), order(a)).text).toBe('Завершено');
    expect(liveOrders(getState(), c).map((o) => o.id)).toEqual([a, b]); // остаётся в своём контейнере
  });

  it('когда завершены все заказы контейнера — предлагается архивация; без подтверждения контейнер остаётся', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A' }), '');
    const b = addOrder(c, input({ name: 'B' }), '');
    ask.mockResolvedValueOnce(true);
    await finishWithFlow(a);
    expect(ask).toHaveBeenCalledTimes(1);

    ask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await finishWithFlow(b);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls[2][0].title).toContain('123 контейнер');
    expect(ask.mock.calls[2][0].ok).toBe('В архив');
    expect(container(c)).toMatchObject({ archived: false, deletedAt: null });
  });

  it('архивация после подтверждения; архив — не удаление, контейнер можно вернуть (§17.1, §20)', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'A' }), 'заметка');
    ask.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    await finishWithFlow(a);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(container(c)).toMatchObject({ archived: true, deletedAt: null });
    expect(trashItems(getState())).toEqual([]);
    expect(liveOrders(getState(), c).map((o) => o.id)).toEqual([a]);
    expect(orderTasks(getState(), a).every((t) => t.done)).toBe(true);
    setArchived(c, false);
    expect(container(c).archived).toBe(false);
  });

  it('возврат задачи в завершённом заказе возвращает заказ в работу; повторное выполнение снова предлагает завершить (§10.3)', async () => {
    const o = newOrder();
    const list = orderTasks(getState(), o);
    for (const t of list) toggleTask(t.id);
    setOrderStatus(o, 'done');
    await toggleWithFlow(list[0].id); // вернуть
    expect(order(o)).toMatchObject({ status: 'active', doneAt: null });
    expect(ask).not.toHaveBeenCalled();
    ask.mockResolvedValueOnce(false);
    await toggleWithFlow(list[0].id); // снова сделать
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].title).toBe('Все задачи выполнены. Завершить заказ?');
  });

  it('заказ, завершённый вручную, не спрашивают повторно при отметке оставшейся задачи', async () => {
    const o = newOrder();
    const list = orderTasks(getState(), o);
    for (const t of list.slice(0, -1)) toggleTask(t.id);
    setOrderStatus(o, 'done');
    await toggleWithFlow(list[list.length - 1].id);
    expect(ask).not.toHaveBeenCalled();
    expect(order(o).status).toBe('done');
  });
});

// =====================================================================================

describe('Изменение параметров существующего заказа (§5.2)', () => {
  it('снятие «Новинок»: видно, какие задачи станут лишними; если пользователь оставляет — ничего не удаляется', () => {
    const o = newOrder({ novelties: true });
    const so = byTitle(o, T.samplesOk);
    toggleTask(so.id);
    const plan = planFlags(o, { novelties: false, chz: false, atk: false });
    expect(plan.remove.map((t) => t.title).sort()).toEqual([...NOV].sort());
    expect(plan.remove.find((t) => t.id === so.id)?.done).toBe(true);
    expect(plan.add).toEqual([]);

    updateOrder(o, { ...inputOf(order(o)), novelties: false }, false);
    expect(order(o).novelties).toBe(false);
    expect(setDiff(titlesOf(o), [...BASE, ...NOV])).toEqual(NO_DIFF);
    expect(task(so.id)).toMatchObject({ done: true, deletedAt: null });
    expect(task(so.id).history).toHaveLength(1);
  });

  it('подтверждённое снятие убирает задачи в корзину, а не стирает историю', () => {
    const o = newOrder({ novelties: true });
    const so = byTitle(o, T.samplesOk);
    toggleTask(so.id);
    updateOrder(o, { ...inputOf(order(o)), novelties: false }, true);
    expect(titlesOf(o)).toEqual(BASE);
    expect(task(so.id).deletedAt).not.toBeNull();
    expect(task(so.id)).toMatchObject({ done: true });
    expect(task(so.id).history).toHaveLength(1);
    expect(trashItems(getState()).filter((i) => i.type === 'task').map((i) => i.title).sort()).toEqual([...NOV].sort());
  });

  it('повторное включение параметра возвращает ту же задачу с её статусом и историей, без дублей', () => {
    const o = newOrder({ novelties: true });
    const so = byTitle(o, T.samplesOk);
    toggleTask(so.id);
    const snapHistory = clone(task(so.id).history);
    updateOrder(o, { ...inputOf(order(o)), novelties: false }, true);
    updateOrder(o, { ...inputOf(order(o)), novelties: true }, false);
    expect(setDiff(titlesOf(o), [...BASE, ...NOV])).toEqual(NO_DIFF);
    expect(byTitle(o, T.samplesOk).id).toBe(so.id);
    expect(task(so.id)).toMatchObject({ done: true, deletedAt: null });
    expect(task(so.id).history).toEqual(snapHistory);
    expect(trashItems(getState())).toEqual([]);
  });

  it('включение «Честного знака» в существующем заказе: ветка встаёт на свои места, выполненные задачи не сбрасываются', () => {
    const o = newOrder();
    for (const t of [T.erp, T.prepay, T.pack, T.labels]) toggleTask(byTitle(o, t).id);
    const doneBefore = orderTasks(getState(), o).filter((t) => t.done).map((t) => t.id).sort();
    expect(planFlags(o, { novelties: false, chz: true, atk: false }).remove).toEqual([]);

    updateOrder(o, { ...inputOf(order(o)), chz: true, atk: false }, false);
    const titles = titlesOf(o);
    expect(setDiff(titles, chzMain(false, false))).toEqual(NO_DIFF);
    expect(orderViolations(titles, chzMain(false, false))).toEqual([]);
    expect(orderTasks(getState(), o).filter((t) => t.done).map((t) => t.id).sort()).toEqual(doneBefore);
    expect(orderLine(getState(), order(o)).text).toBe(T.topup);
  });

  it('АТК «да» → «нет»: лишние «Сделать АТК» и «Расформировать АТК», появляется выгрузка кодов, подсказки обновляются', () => {
    const o = newOrder({ chz: true, atk: true });
    const atkTask = byTitle(o, T.atk);
    toggleTask(atkTask.id);
    const plan = planFlags(o, { novelties: false, chz: true, atk: false });
    expect(plan.remove.map((t) => t.title).sort()).toEqual([T.atk, T.atkDisband].sort());
    expect(plan.add.map((t) => t.title)).toEqual([T.codesExport]);

    updateOrder(o, { ...inputOf(order(o)), atk: false }, true);
    const titles = titlesOf(o);
    expect(setDiff(titles, chzMain(false, false))).toEqual(NO_DIFF);
    expect(orderViolations(titles, chzMain(false, false))).toEqual([]);
    expect(byTitle(o, T.docsPack).note).toMatch(/список кодов/i);
    expect(byTitle(o, T.circulation).note).toMatch(/списку кодов/i);
    expect(task(atkTask.id).done).toBe(true);
    expect(task(atkTask.id).deletedAt).not.toBeNull();
  });

  it('форма заказа: снятие «Новинок» спрашивает подтверждение; «Оставить» сохраняет задачи', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Игрушки', novelties: true }), '');
    const so = byTitle(o, T.samplesOk);
    toggleTask(so.id);
    const onClose = vi.fn();
    const host = await render(createElement(OrderSheet, { open: true, onClose, containerId: c, edit: order(o) }));
    await click(host.querySelector('[aria-label="Есть новинки"]'), 'переключатель «Есть новинки»');
    ask.mockResolvedValueOnce(false);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');

    expect(ask).toHaveBeenCalledTimes(1);
    const q = ask.mock.calls[0][0];
    for (const t of NOV) expect(q.text).toContain(t);
    expect(onClose).toHaveBeenCalled();
    expect(order(o).novelties).toBe(false);
    expect(setDiff(titlesOf(o), [...BASE, ...NOV])).toEqual(NO_DIFF);
    expect(task(so.id)).toMatchObject({ done: true, deletedAt: null });
  });

  it('форма заказа: подтверждение «Убрать» переносит лишние задачи в корзину', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Игрушки', chz: true, atk: true }), '');
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    await click(host.querySelector('[aria-label="Будем делать АТК"]'), 'переключатель «Будем делать АТК»');
    ask.mockResolvedValueOnce(true);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(order(o).atk).toBe(false);
    expect(setDiff(titlesOf(o), chzMain(false, false))).toEqual(NO_DIFF);
    expect(trashItems(getState()).map((i) => i.title).sort()).toEqual([T.atk, T.atkDisband].sort());
  });

  it('форма заказа: перенос даты готовности и смена сумм не задают лишних вопросов и не трогают чек-лист', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда', novelties: true, readyAt: '2026-12-15' }), '');
    const before = titlesOf(o);
    const edited = { ...order(o) };
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: edited }));
    const dateInputs = host.querySelectorAll('input[type="date"]');
    expect(dateInputs.length).toBeGreaterThanOrEqual(2);
    await setValue(dateInputs[1], '2026-12-20', '«Дата готовности»');
    const money = host.querySelectorAll('input.num');
    await setValue(money[0], '15000', '«Сумма заказа»');
    await blur(money[0]);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(order(o).amount).toBe(15000);
    expect(ask).not.toHaveBeenCalled();
    expect(order(o).readyAt).toBe('2026-12-20');
    expect(titlesOf(o)).toEqual(before);
  });
});

// =====================================================================================

describe('Напоминания (§14)', () => {
  it('в 11:00 по местному времени, отдельно по каждой задаче, текст «контейнер — задача»', async () => {
    setNow(2026, 12, 10, 9);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    setTaskDue(byTitle(o, T.labels).id, '2026-12-10');
    setTaskDue(byTitle(o, T.pack).id, '2026-12-10');
    setNow(2026, 12, 10, 10, 59);
    await runReminders();
    expect(sent).toEqual([]);
    setNow(2026, 12, 10, 11, 0);
    await runReminders();
    expect(sent.map((n) => n.title).sort()).toEqual(['123 контейнер — Сделать этикетки', '123 контейнер — Согласовать упаковку / логотип / открытку'].sort());
    await runReminders();
    expect(sent).toHaveLength(2);
  });

  it('просроченная задача напоминает каждый день в 11:00, пока не выполнена', async () => {
    setNow(2026, 12, 8, 9);
    const o = newOrder();
    const t = byTitle(o, T.labels);
    setTaskDue(t.id, '2026-12-08');
    setNow(2026, 12, 8, 11, 0);
    await runReminders();
    setNow(2026, 12, 9, 11, 10);
    await runReminders();
    await runReminders();
    setNow(2026, 12, 10, 11, 0);
    await runReminders();
    expect(taskNotes(t.id)).toHaveLength(3);
    expect(taskNotes(t.id)[1].body).toMatch(/просроч/i);
    toggleTask(t.id);
    setNow(2026, 12, 11, 11, 0);
    await runReminders();
    expect(taskNotes(t.id)).toHaveLength(3);
  });

  it('перенос срока: по старой дате не напоминает, по новой — напоминает', async () => {
    setNow(2026, 12, 1, 9);
    const o = newOrder();
    const t = byTitle(o, T.pack);
    setTaskDue(t.id, '2026-12-12');
    setTaskDue(t.id, '2026-12-14');
    setNow(2026, 12, 12, 11, 30);
    await runReminders();
    expect(taskNotes(t.id)).toEqual([]);
    setNow(2026, 12, 14, 11, 30);
    await runReminders();
    expect(taskNotes(t.id)).toHaveLength(1);
  });

  it('задача без срока не создаёт уведомлений', async () => {
    setNow(2026, 12, 10, 12);
    const o = newOrder({ novelties: true, chz: true });
    addCustomTask(o, 'Без срока', 'extra', null, '');
    await runReminders();
    expect(sent).toEqual([]);
  });

  it('сроки считаются по местной дате устройства (у полуночи)', () => {
    setNow(2026, 12, 10, 23, 59);
    expect(today()).toBe('2026-12-10');
    const o = newOrder();
    const t = byTitle(o, T.labels);
    setTaskDue(t.id, '2026-12-10');
    expect(ids(center().todayList)).toEqual([t.id]);
    setNow(2026, 12, 11, 0, 1);
    expect(ids(center().todayList)).toEqual([]);
    expect(ids(center().overdue)).toEqual([t.id]);
  });

  it('при смене часового пояса 11:00 и «сегодня» берутся по новому местному времени (§14.1, §19.5)', async () => {
    // Node подхватывает новое значение TZ сразу; типов @types/node в проекте нет — берём process через globalThis.
    const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
    const prevTZ = env.TZ;
    try {
      env.TZ = 'Europe/Moscow';
      vi.setSystemTime(Date.UTC(2026, 11, 10, 2, 0)); // 05:00 по Москве
      const c = addContainer('1', '123 контейнер');
      const o = addOrder(c, input(), '');
      const t = byTitle(o, T.labels);
      setTaskDue(t.id, '2026-12-10');
      await runReminders();
      expect(taskNotes(t.id)).toEqual([]);
      env.TZ = 'Asia/Vladivostok'; // то же мгновение — уже 12:00 по местному времени
      await runReminders();
      expect(taskNotes(t.id)).toHaveLength(1);
      expect(taskNotes(t.id)[0].title).toBe('123 контейнер — Сделать этикетки');
    } finally {
      if (prevTZ === undefined) delete env.TZ; else env.TZ = prevTZ;
    }
  });
});

// =====================================================================================

describe('Пользовательские задачи и комментарии (§11, §16)', () => {
  it('своя задача — в выбранный этап или в «Дополнительные задачи»; без срока — нет в центре и нет уведомлений', async () => {
    setNow(2026, 12, 10, 12);
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const shipStage = byTitle(o, T.book).stage;
    const x = addCustomTask(o, 'Позвонить на склад', shipStage, null, 'уточнить адрес');
    const y = addCustomTask(o, 'Заказать пломбы', 'extra', '2026-12-10', '');
    expect(task(x)).toMatchObject({ stage: shipStage, kind: 'custom', due: null, done: false });
    expect(titlesOf(o).at(-1)).toBe('Заказать пломбы');
    const titles = titlesOf(o);
    expect(titles.indexOf('Позвонить на склад')).toBeGreaterThan(titles.indexOf(T.book));
    expect(titles.indexOf('Позвонить на склад')).toBeLessThan(titles.indexOf(T.docsPack));
    expect(ids(center().todayList)).toEqual([y]);
    await runReminders();
    expect(taskNotes(x)).toEqual([]);
    expect(taskNotes(y)).toHaveLength(1);
    expect(getState().comments.filter((cm) => cm.targetType === 'task' && cm.targetId === x).map((cm) => cm.text)).toEqual(['уточнить адрес']);
    // порядок своих задач можно менять и переносить их между этапами
    const z = addCustomTask(o, 'Ещё одна', 'extra', null, '');
    reorderStage([z, y]);
    expect(titlesOf(o).slice(-2)).toEqual(['Ещё одна', 'Заказать пломбы']);
    moveTask(z, byTitle(o, T.erp).stage);
    expect(task(z).stage).toBe(byTitle(o, T.erp).stage);
  });

  it('удалённая своя задача попадает в корзину и восстанавливается', () => {
    const o = newOrder();
    const x = addCustomTask(o, 'Своя', 'extra', null, '');
    deleteTask(x);
    expect(titlesOf(o)).not.toContain('Своя');
    const items = trashItems(getState());
    expect(items).toEqual([expect.objectContaining({ type: 'task', id: x, title: 'Своя' })]);
    restoreItem(items[0]);
    expect(titlesOf(o)).toContain('Своя');
  });

  it('карточка задачи без срока показывает «Без срока»', async () => {
    const o = newOrder();
    const x = addCustomTask(o, 'Своя', 'extra', null, '');
    const host = await render(createElement(TaskScreen, { id: x }));
    expect(host.textContent).toContain('Без срока');
  });

  it('комментарии — лента с датой и временем; новая запись не заменяет старую; правка и удаление', () => {
    const o = newOrder();
    const t = byTitle(o, T.labels);
    setNow(2026, 12, 12, 10, 0);
    addComment('task', t.id, 'Добавлен комментарий');
    setNow(2026, 12, 15, 11, 0);
    addComment('task', t.id, 'Добавлен новый комментарий');
    setNow(2026, 12, 18, 12, 0);
    addComment('task', t.id, 'Добавлено уточнение');
    const feed = () => getState().comments.filter((c) => c.targetId === t.id && !c.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
    expect(feed().map((c) => [c.text, c.createdAt])).toEqual([
      ['Добавлен комментарий', ts(2026, 12, 12, 10)],
      ['Добавлен новый комментарий', ts(2026, 12, 15, 11)],
      ['Добавлено уточнение', ts(2026, 12, 18, 12)],
    ]);
    setNow(2026, 12, 19, 9, 0);
    editComment(feed()[0].id, 'Исправлено');
    expect(feed()[0]).toMatchObject({ text: 'Исправлено', createdAt: ts(2026, 12, 12, 10), editedAt: ts(2026, 12, 19, 9) });
    removeComment(feed()[1].id);
    expect(feed().map((c) => c.text)).toEqual(['Исправлено', 'Добавлено уточнение']);
    // Удалённая запись — в корзине (§20), а не стёрта.
    expect(trashItems(getState())).toEqual([expect.objectContaining({ type: 'comment', title: 'Добавлен новый комментарий' })]);
  });
});

// =====================================================================================

describe('Резервные копии (§19.4)', () => {
  it('ежедневная копия — один раз в день; копии перед удалением контейнера и окончательным удалением', () => {
    setNow(2026, 12, 1, 9);
    const c = addContainer('1', '123 контейнер');
    addOrder(c, input(), '');
    dailyBackup();
    dailyBackup();
    expect(listBackups().filter((b) => b.reason === 'Ежедневная копия')).toHaveLength(1);
    setNow(2026, 12, 2, 9);
    dailyBackup();
    expect(listBackups().filter((b) => b.reason === 'Ежедневная копия')).toHaveLength(2);

    deleteContainer(c);
    expect(listBackups()[0].data.containers.find((x) => x.id === c)?.deletedAt).toBeNull();
    purgeItem(trashItems(getState())[0]);
    const last = listBackups()[0];
    expect(last.data.containers.map((x) => x.id)).toEqual([c]);
    expect(last.data.orders).toHaveLength(1);
    expect(last.data.tasks.length).toBeGreaterThan(0);
  });
});

// =====================================================================================

describe('Экраны (отрисовка в happy-dom)', () => {
  it('центр задач: сначала просроченные, затем сегодня, внутри — по контейнерам; только контейнер и задача (§13.2–§13.3)', async () => {
    setNow(2026, 12, 10, 9, 0);
    const c1 = addContainer('1', '123 контейнер');
    const c2 = addContainer('2', '112 контейнер');
    const c3 = addContainer('3', '111 контейнер');
    const o1 = addOrder(c1, input({ name: 'Синий глаз' }), '');
    const o2 = addOrder(c2, input({ name: 'Посуда' }), '');
    const o3 = addOrder(c3, input({ name: 'Игрушки' }), '');
    addComment('task', byTitle(o1, T.labels).id, 'секретный комментарий');
    setTaskDue(byTitle(o1, T.labels).id, '2026-12-05');
    setTaskDue(byTitle(o1, T.photoCheck).id, '2026-12-08');
    setTaskDue(byTitle(o2, T.pack).id, '2026-12-07');
    setTaskDue(byTitle(o3, T.invoice).id, '2026-12-10');
    setTaskDue(byTitle(o3, T.book).id, '2026-12-20'); // будущая — в «Скоро», под своей датой

    const host = await render(createElement(TasksScreen));
    const sections = [...host.querySelectorAll('section')].map((sec) => ({
      title: sec.querySelector('h2')?.textContent,
      groups: [...sec.querySelectorAll('.center-card')].map((card) => ({
        c: card.querySelector('.center-head b')?.textContent,
        tasks: [...card.querySelectorAll('.center-task-title')].map((x) => x.textContent),
      })),
    }));
    expect(sections).toEqual([
      { title: 'Просрочено', groups: [{ c: '123 контейнер', tasks: [T.labels, T.photoCheck] }, { c: '112 контейнер', tasks: [T.pack] }] },
      { title: 'Сегодня', groups: [{ c: '111 контейнер', tasks: [T.invoice] }] },
      { title: 'Скоро', groups: [] }, // по датам, а не по контейнерам
    ]);
    const soon = [...host.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Скоро')!;
    expect(soon.querySelector('.day-title')?.textContent).toBe('Вс, 20 декабря');
    expect([...soon.querySelectorAll('.center-task')].map((r) => [r.querySelector('.center-task-title')?.textContent, r.querySelector('.center-task-sub')?.textContent]))
      .toEqual([[T.book, '111 контейнер']]);
    for (const name of ['Синий глаз', 'Посуда', 'Игрушки', 'секретный комментарий']) expect(host.textContent).not.toContain(name);

    // нажатие на задачу открывает её заказ с этой задачей (ТЗ 13.4)
    const row = [...host.querySelectorAll('.center-task')].find((r) => r.textContent?.includes(T.invoice))!;
    await click(row, 'строка задачи');
    expect(location.hash).toBe(`#/o/${o3}?focus=${byTitle(o3, T.invoice).id}`);

    // «Сделано» прямо из центра — задача сразу исчезает
    const overdueRow = [...host.querySelectorAll('.center-task')].find((r) => r.textContent?.includes(T.pack))!;
    await click(overdueRow.querySelector('[aria-label="Отметить сделанным"]'), 'кнопка «Отметить сделанным»');
    expect(task(byTitle(o2, T.pack).id).done).toBe(true);
    expect(host.textContent).not.toContain(T.pack);
    expect(host.textContent).not.toContain('112 контейнер');

    // вернули в работу — снова в центре
    await mutate(() => { toggleTask(byTitle(o2, T.pack).id); });
    expect(host.textContent).toContain(T.pack);
  });

  it('чек-лист: этапы раскрываются независимо; свернутый этап с просрочкой помечен; нет счётчиков «2 из 5» (§10.5)', async () => {
    setNow(2026, 12, 10);
    const o = newOrder({ novelties: true, chz: true });
    setTaskDue(byTitle(o, T.labels).id, '2026-12-05');
    const host = await render(createElement(OrderScreen, { id: o }));
    const stages = () => [...host.querySelectorAll('section.stage')] as HTMLElement[];
    const withTask = stages().find((s) => [...s.querySelectorAll('.task-title')].some((x) => x.textContent === T.labels))!;
    expect(withTask).toBeDefined();
    const row = [...withTask.querySelectorAll('.task-row')].find((r) => r.querySelector('.task-title')?.textContent === T.labels)!;
    expect(row.querySelector('.task-sub')?.textContent).toMatch(/Просрочено/);

    await click(withTask.querySelector('.stage-head'), 'заголовок этапа');
    expect(withTask.querySelector('.task-row')).toBeNull();
    expect(withTask.querySelector('.stage-flag')).not.toBeNull();

    const closed = stages().filter((s) => s !== withTask && !s.classList.contains('is-open'));
    expect(closed.length).toBeGreaterThanOrEqual(2);
    await click(closed[0].querySelector('.stage-head'), 'заголовок этапа');
    await click(closed[1].querySelector('.stage-head'), 'заголовок этапа');
    expect(closed[0].classList.contains('is-open')).toBe(true);
    expect(closed[1].classList.contains('is-open')).toBe(true);

    expect(host.textContent).not.toMatch(/\d+\s*из\s*\d+/);
    expect(host.textContent).not.toMatch(/\d+\s*\/\s*\d+/);
  });

  it('экран заказа после отказа предлагает «Все задачи выполнены. Завершить заказ?» и завершает с подтверждением', async () => {
    const o = newOrder();
    for (const t of orderTasks(getState(), o)) toggleTask(t.id);
    const host = await render(createElement(OrderScreen, { id: o }));
    expect(host.textContent).toContain('Все задачи выполнены. Завершить заказ?');
    expect(order(o).status).toBe('active');
    ask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await click(buttonByText(host.querySelector('.banner-done')!, 'Завершить'), 'кнопка «Завершить»');
    expect(ask.mock.calls[0][0].title).toBe('Все задачи выполнены. Завершить заказ?');
    expect(order(o).status).toBe('done');
    expect(host.textContent).toContain('Завершено');
  });

  it('главная: контейнеры с текущими задачами заказов; завершённый контейнер не исчезает до архивации (§2.1)', async () => {
    const c1 = addContainer('1', '123 контейнер');
    const a = addOrder(c1, input({ name: 'Синий глаз' }), '');
    const b = addOrder(c1, input({ name: 'Игрушки', chz: true }), '');
    const c2 = addContainer('2', '112 контейнер');
    const p = addOrder(c2, input({ name: 'Посуда' }), '');
    for (const t of [T.erp, T.prepay, T.pack]) toggleTask(byTitle(a, t).id);
    for (const t of [T.erp, T.prepay, T.pack, T.labels, T.topup]) toggleTask(byTitle(b, t).id);
    for (const t of orderTasks(getState(), p)) toggleTask(t.id);
    setOrderStatus(p, 'done');

    const host = await render(createElement(Home));
    const cards = [...host.querySelectorAll('.container-card')].map((card) => card.textContent ?? '');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toContain('123 контейнер');
    expect(cards[0]).toContain(`Синий глаз — ${T.labels}`);
    expect(cards[0]).toContain(`Игрушки — ${T.emit}`);
    expect(cards[1]).toContain('112 контейнер — Посуда');
    expect(cards[1]).toContain('Завершено');

    await mutate(() => setArchived(c2, true));
    expect(host.textContent).not.toContain('112 контейнер');
    expect(host.textContent).toContain('123 контейнер');
  });

  it('корзина: окончательное удаление только после подтверждения, для контейнера — предупреждение о вложенных данных (§17.5)', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда' }), 'заметка');
    deleteContainer(c);
    const host = await render(createElement(TrashScreen));
    expect(host.textContent).toContain('123 контейнер');

    ask.mockResolvedValueOnce(false);
    await click(host.querySelector('[aria-label="Удалить навсегда"]'), 'кнопка «Удалить навсегда»');
    expect(ask).toHaveBeenCalledTimes(1);
    const q = ask.mock.calls[0][0];
    expect(q.danger).toBe(true);
    expect(q.text).toMatch(/заказ/i);
    expect(q.text).toMatch(/задач/i);
    expect(q.text).toMatch(/коммент|замет/i);
    expect(q.text).toMatch(/транспорт/i);
    expect(getState().containers.some((x) => x.id === c)).toBe(true);
    expect(getState().orders.some((x) => x.id === o)).toBe(true);

    ask.mockResolvedValueOnce(true);
    await click(host.querySelector('[aria-label="Удалить навсегда"]'), 'кнопка «Удалить навсегда»');
    expect(getState().containers.some((x) => x.id === c)).toBe(false);
    expect(getState().orders.some((x) => x.id === o)).toBe(false);
    expect(getState().tasks.some((t) => t.orderId === o)).toBe(false);
    expect(getState().comments).toEqual([]);
    expect(host.textContent).toContain('Корзина пуста');
  });

  it('корзина: восстановление контейнера кнопкой возвращает его со всеми заказами', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда' }), '');
    deleteContainer(c);
    const host = await render(createElement(TrashScreen));
    await click(host.querySelector('[aria-label="Восстановить"]'), 'кнопка «Восстановить»');
    expect(container(c).deletedAt).toBeNull();
    expect(liveOrders(getState(), c).map((x) => x.id)).toEqual([o]);
    expect(ask).not.toHaveBeenCalled(); // восстановление без лишних вопросов (§18.2)
  });

  it('создание контейнера: номер и название обязательны; после сохранения открывается контейнер (§3)', async () => {
    const onClose = vi.fn();
    const host = await render(createElement(ContainerSheet, { open: true, onClose }));
    const create = () => buttonByText(host, 'Создать') as HTMLButtonElement;
    expect(create().disabled).toBe(true);
    await setValue(host.querySelector('input[placeholder*="123 контейнер"]'), '123 контейнер', 'название');
    expect(create().disabled).toBe(true);
    await setValue(host.querySelector('input[placeholder*="MSCU"]'), 'MSCU 123456-7', 'номер');
    expect(create().disabled).toBe(false);
    await click(create(), 'кнопка «Создать»');
    const s = getState();
    expect(s.containers).toHaveLength(1);
    expect(s.containers[0]).toMatchObject({ number: 'MSCU 123456-7', name: '123 контейнер' });
    expect(location.hash).toBe(`#/c/${s.containers[0].id}`);
    expect(onClose).toHaveBeenCalled();
  });

  it('страница контейнера: название и номер, транспортные данные (пусты), заказы с текущей задачей и статусом, заметки, «+ Добавить заказ» под списком (§3, §4)', async () => {
    const c = addContainer('MSCU 123456-7', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз' }), '');
    const b = addOrder(c, input({ name: 'Посуда' }), '');
    for (const t of orderTasks(getState(), b)) toggleTask(t.id);
    setOrderStatus(b, 'done');
    const host = await render(createElement(ContainerScreen, { id: c }));
    const text = host.textContent ?? '';
    for (const part of ['123 контейнер', 'MSCU 123456-7', 'Транспортные данные', 'Пока не заполнены', 'Заметки контейнера']) expect(text).toContain(part);
    const cards = [...host.querySelectorAll('.order-card')];
    expect(cards.map((x) => x.querySelector('b')?.textContent)).toEqual(['Синий глаз', 'Посуда']);
    expect(cards[0].textContent).toContain(T.erp);
    expect(cards[1].textContent).toContain('Завершено');
    const addBtn = [...host.querySelectorAll('button')].find((x) => x.textContent?.includes('Добавить заказ'));
    expect(addBtn).toBeDefined();
    expect(cards[cards.length - 1].compareDocumentPosition(addBtn!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order(a).status).toBe('active');
  });

  it('форма нового заказа: все поля ТЗ, вопрос про АТК — только при «Честном знаке»; после сохранения открывается заказ (§5.1)', async () => {
    const c = addContainer('1', '123 контейнер');
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c }));
    const text = () => host.textContent ?? '';
    for (const label of ['Название заказа', 'Есть новинки', 'Есть «Честный знак»', 'Дата размещения', 'Дата готовности', 'Сумма заказа', 'Были скидки', 'Сумма аванса', 'Сумма депозита']) {
      expect(text()).toContain(label);
    }
    expect(host.querySelector('textarea[placeholder="Комментарий к заказу"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Будем делать АТК"]')).toBeNull();
    await click(host.querySelector('[aria-label="Есть Честный знак"]'), 'переключатель ЧЗ');
    expect(host.querySelector('[aria-label="Будем делать АТК"]')).not.toBeNull();
    await click(host.querySelector('[aria-label="Будем делать АТК"]'), 'переключатель АТК');
    await click(host.querySelector('[aria-label="Есть новинки"]'), 'переключатель новинок');
    await click(host.querySelector('[aria-label="Были скидки"]'), 'переключатель скидок');
    await setValue(host.querySelector('input[placeholder="Например, Игрушки"]'), 'Игрушки', 'название заказа');
    const dates = host.querySelectorAll('input[type="date"]');
    await setValue(dates[0], '2026-11-20', 'дата размещения');
    await setValue(dates[1], '2026-12-15', 'дата готовности');
    const money = host.querySelectorAll('input.num');
    expect(money).toHaveLength(4); // + «Сумма баланса» (необязательная)
    for (const [i, v] of (['12 000', '3000', '1200,5'] as const).entries()) { await setValue(money[i], v); await blur(money[i]); }
    await setValue(host.querySelector('textarea[placeholder="Комментарий к заказу"]'), 'Согласован депозит 10%', 'комментарий');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');

    const o = getState().orders[0];
    expect(o).toMatchObject({
      name: 'Игрушки', novelties: true, chz: true, atk: true, discount: true,
      placedAt: '2026-11-20', readyAt: '2026-12-15', amount: 12000, advance: 3000, deposit: 1200.5,
    });
    expect(getState().comments.map((x) => x.text)).toEqual(['Согласован депозит 10%']);
    expect(location.hash).toBe(`#/o/${o.id}`);
    expect(setDiff(titlesOf(o.id), [...chzMain(true, true), ...NOV])).toEqual(NO_DIFF);
  });

  it('транспортные данные: все поля пусты с момента создания; ввод и история изменений внутри контейнера (§15)', async () => {
    setNow(2026, 12, 1, 10, 0);
    const c = addContainer('1', '123 контейнер');
    const host = await render(createElement(TransportScreen, { id: c }));
    const dates = host.querySelectorAll('input[type="date"]');
    const money = host.querySelectorAll('input.num');
    const curs = host.querySelectorAll('select');
    expect(dates).toHaveLength(3);
    expect(money).toHaveLength(2);
    expect(curs).toHaveLength(2);
    expect([...dates, ...money].every((x) => (x as HTMLInputElement).value === '')).toBe(true);
    expect(host.textContent).toContain('Изменений пока не было');

    await setValue(dates[1], '2026-12-20', 'ETA');
    setNow(2026, 12, 12, 9, 30);
    await setValue(dates[1], '2026-12-24', 'ETA');
    await setValue(money[0], '4500', 'фрахт');
    await blur(money[0]);
    await setValue(money[1], '450000', 'ЖД');
    await blur(money[1]);
    await setValue(curs[0], 'USD', 'валюта фрахта');
    await setValue(curs[1], 'RUB', 'валюта ЖД');
    expect(container(c).transport).toMatchObject({ eta: '2026-12-24', freight: { amount: 4500, cur: 'USD' }, rail: { amount: 450000, cur: 'RUB' } });
    await setValue(curs[0], 'CNY', 'валюта фрахта');
    expect(container(c).transport.freight.cur).toBe('CNY');
    expect(container(c).transport.rail.cur).toBe('RUB');

    const histBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('История изменений'));
    await click(histBtn, 'кнопка «История изменений»');
    const hist = host.querySelector('.history')?.textContent ?? '';
    expect(hist).toContain('ETA: 20.12.2026 → 24.12.2026');
    expect(hist).toContain('12.12.2026 09:30');
  });

  it('архив: архивные контейнеры — в отдельном разделе, открываются и возвращаются в работу (§17.1)', async () => {
    const c = addContainer('1', '123 контейнер');
    addOrder(c, input(), '');
    addContainer('2', 'Активный контейнер');
    setArchived(c, true);
    const host = await render(createElement(ArchiveScreen));
    expect(host.textContent).toContain('123 контейнер');
    expect(host.textContent).not.toContain('Активный контейнер');
    await click(host.querySelector('.container-card'), 'карточка контейнера');
    expect(location.hash).toBe(`#/c/${c}`);
    const page = await render(createElement(ContainerScreen, { id: c }));
    expect(page.textContent).toContain('Контейнер в архиве');
    await click(buttonByText(page.querySelector('.banner')!, 'Вернуть в работу'), 'кнопка «Вернуть в работу»');
    expect(container(c).archived).toBe(false);
  });

  it('карточка задачи: «Сделано» с датой и временем; после возврата история выполнения видна (§10.2–§10.3)', async () => {
    setNow(2026, 12, 10, 14, 35);
    const o = newOrder();
    const t = byTitle(o, T.labels);
    const host = await render(createElement(TaskScreen, { id: t.id }));
    await click(buttonByText(host, 'Сделано'), 'кнопка «Сделано»');
    expect(host.textContent).toContain('Сделано 10.12.2026 14:35');
    setNow(2026, 12, 10, 16, 5);
    await click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Вернуть в работу')), 'кнопка «Вернуть в работу»');
    expect(task(t.id).done).toBe(false);
    const hist = host.querySelector('.history')?.textContent ?? '';
    expect(hist).toContain('10.12.2026 14:35');
    expect(hist).toContain('Отмечено «Сделано»');
    expect(hist).toContain('10.12.2026 16:05');
    expect(hist).toContain('Возвращено в работу');
  });

  it('«Забукировать судно» — обычная задача «Сделано / Не сделано» с переходом к транспортным данным (§7.1)', async () => {
    const o = newOrder();
    const t = byTitle(o, T.book);
    const host = await render(createElement(TaskScreen, { id: t.id }));
    expect(host.textContent).toContain('Транспортные данные');
    expect(buttonByText(host, 'Сделано')).toBeDefined();
    await click(host.querySelector('.nav-card'), 'переход к транспортным данным');
    expect(location.hash).toBe(`#/c/${order(o).containerId}/transport`);
  });

  it('порядок контейнеров на главной меняется и сохраняется (§2.1)', async () => {
    const c1 = addContainer('1', 'Первый');
    const c2 = addContainer('2', 'Второй');
    const c3 = addContainer('3', 'Третий');
    reorderContainers([c3, c1, c2]);
    const host = await render(createElement(Home));
    expect([...host.querySelectorAll('.container-title')].map((x) => x.textContent)).toEqual(['Третий', 'Первый', 'Второй']);
    const saved = JSON.parse(localStorage.getItem('kontrol-postavok:v1')!) as State;
    expect([...saved.containers].sort((a, b) => a.pos - b.pos).map((x) => x.name)).toEqual(['Третий', 'Первый', 'Второй']);
  });

  it('задачи можно перетаскивать между этапами: все этапы чек-листа — одна область перетаскивания (§10.4, §11.2)', async () => {
    const o = newOrder();
    const host = await render(createElement(OrderScreen, { id: o }));
    for (const st of [...host.querySelectorAll('section.stage')]) {
      if (!st.classList.contains('is-open')) await click(st.querySelector('.stage-head'), 'заголовок этапа');
    }
    const perStage = [...host.querySelectorAll('section.stage')].map((st) =>
      [...new Set([...st.querySelectorAll('.grip')].map((g) => g.getAttribute('aria-describedby')))]);
    expect(perStage.length).toBeGreaterThan(1);
    expect(perStage.every((g) => g.length === 1)).toBe(true);
    // Одна DnD-область на весь чек-лист — иначе задачу можно перетащить только внутри её этапа.
    expect(new Set(perStage.flat()).size).toBe(1);
  });

  it('перенос задачи в другой этап с карточки задачи (выбор «Этап») сохраняет статус и историю', async () => {
    const o = newOrder();
    const t = byTitle(o, T.photoCheck);
    toggleTask(t.id);
    const host = await render(createElement(TaskScreen, { id: t.id }));
    const select = host.querySelector('select.inline-select');
    await setValue(select, 'extra', 'выбор этапа');
    expect(task(t.id)).toMatchObject({ stage: 'extra', done: true });
    expect(task(t.id).history).toHaveLength(1);
    expect(titlesOf(o).at(-1)).toBe(T.photoCheck);
  });

  it('страница контейнера, где все заказы завершены, предлагает архивацию и архивирует только после подтверждения (§2.1)', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    for (const t of orderTasks(getState(), o)) toggleTask(t.id);
    setOrderStatus(o, 'done');
    const host = await render(createElement(ContainerScreen, { id: c }));
    const banner = host.querySelector('.banner-done');
    expect(banner?.textContent).toContain('Архивировать контейнер?');
    ask.mockResolvedValueOnce(false);
    await click(buttonByText(banner!, 'В архив'), 'кнопка «В архив»');
    expect(container(c).archived).toBe(false);
    ask.mockResolvedValueOnce(true);
    await click(buttonByText(host.querySelector('.banner-done')!, 'В архив'), 'кнопка «В архив»');
    expect(container(c).archived).toBe(true);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('ручное завершение заказа из меню при невыполненных задачах — только после подтверждения (§12)', async () => {
    const o = newOrder();
    const host = await render(createElement(OrderScreen, { id: o }));
    const openMenu = async () => click(host.querySelector('[aria-label="Ещё"]'), 'меню');
    await openMenu();
    ask.mockResolvedValueOnce(false);
    await click(buttonByText(host, 'Завершить заказ'), 'пункт «Завершить заказ»');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].text).toMatch(/невыполненные/);
    expect(order(o).status).toBe('active');
    await openMenu();
    ask.mockResolvedValueOnce(true);
    await click(buttonByText(host, 'Завершить заказ'), 'пункт «Завершить заказ»');
    expect(order(o).status).toBe('done');
  });
});

// =====================================================================================

describe('Сценарий 10. Офлайн-режим и синхронизация (сервер подменён на сервер в памяти)', () => {
  let online = true;
  beforeEach(() => {
    forgetBase();
    fake.server = null;
    fake.backups.length = 0;
    fake.session = { user: { id: 'owner' } };
    online = true;
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  });
  afterEach(() => {
    fake.session = null;
    delete (navigator as { onLine?: boolean }).onLine;
  });

  it('изменения без интернета сохраняются на устройстве, а после связи уходят на сервер вместе с правками другого устройства', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда' }), '');
    await syncNow();
    expect(fake.server?.version).toBe(1);
    expect(hasUnsynced()).toBe(false);

    online = false;
    const x = byTitle(o, T.labels);
    const y = byTitle(o, T.pack);
    const z = byTitle(o, T.book);
    toggleTask(x.id);
    addComment('task', x.id, 'офлайн-комментарий');
    setTaskDue(y.id, '2026-12-20');
    await syncNow();
    expect(fake.server?.version).toBe(1); // без сети ничего не ушло
    expect(hasUnsynced()).toBe(true);
    const saved = JSON.parse(localStorage.getItem('kontrol-postavok:v1')!) as State;
    expect(saved.tasks.find((t) => t.id === x.id)?.done).toBe(true);
    expect(saved.tasks.find((t) => t.id === y.id)?.due).toBe('2026-12-20');
    expect(saved.comments.map((cm) => cm.text)).toContain('офлайн-комментарий');

    // Тем временем другое устройство поменяло другую задачу.
    const remote = fake.server!.data as State;
    remote.tasks.find((t) => t.id === z.id)!.due = '2026-12-25';
    fake.server = { version: 2, data: remote };

    online = true;
    await syncNow();
    const srv = fake.server!.data as State;
    expect(srv.tasks.find((t) => t.id === x.id)?.done).toBe(true);
    expect(srv.tasks.find((t) => t.id === y.id)?.due).toBe('2026-12-20');
    expect(srv.tasks.find((t) => t.id === z.id)?.due).toBe('2026-12-25');
    expect(srv.comments.map((cm) => cm.text)).toContain('офлайн-комментарий');
    expect(task(z.id).due).toBe('2026-12-25'); // правка другого устройства видна здесь
    expect(hasUnsynced()).toBe(false);
    expect(ask).not.toHaveBeenCalled(); // конфликтов не было
  });

  it('конфликт (одна задача изменена на двух устройствах) не теряет данные молча: другая версия — в резервной копии, пользователь уведомлён', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    await syncNow();
    const y = byTitle(o, T.pack);
    online = false;
    setTaskDue(y.id, '2026-12-20');
    const remote = fake.server!.data as State;
    remote.tasks.find((t) => t.id === y.id)!.due = '2026-12-22';
    fake.server = { version: 2, data: remote };
    online = true;
    await syncNow();
    await settle();
    expect(task(y.id).due).toBe('2026-12-20');
    expect((fake.server!.data as State).tasks.find((t) => t.id === y.id)?.due).toBe('2026-12-20');
    const kept = listBackups().find((b) => b.reason === 'Версия с другого устройства');
    expect(kept?.data.tasks.find((t) => t.id === y.id)?.due).toBe('2026-12-22');
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Данные меняли на двух устройствах' }));
  });

  it('новое устройство получает все данные с сервера', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда' }), 'заметка');
    toggleTask(byTitle(o, T.erp).id);
    const fromOtherDevice = clone(getState());
    wipeLocal();
    forgetBase();
    fake.server = { version: 5, data: fromOtherDevice };
    await syncNow();
    expect(getState().containers.map((x) => x.name)).toEqual(['123 контейнер']);
    expect(titlesOf(o)).toEqual(BASE);
    expect(task(byTitle(o, T.erp).id).done).toBe(true);
    expect(getState().comments.map((x) => x.text)).toEqual(['заметка']);
    expect(hasUnsynced()).toBe(false);
  });

  // Последний тест файла: startSync() включает таймеры и подписки до конца прогона.
  it('синхронизация идёт сама: после изменения и при появлении сети, без кнопки (§19.2–§19.3)', async () => {
    const c = addContainer('1', '123 контейнер');
    startSync();
    await waitFor(() => (fake.server?.data as State | undefined)?.containers?.length === 1);

    online = false;
    window.dispatchEvent(new Event('offline'));
    addOrder(c, input({ name: 'Посуда' }), '');
    await sleep(1200);
    expect((fake.server!.data as State).orders).toHaveLength(0);

    online = true;
    window.dispatchEvent(new Event('online'));
    await waitFor(() => (fake.server!.data as State).orders.length === 1);
    expect((fake.server!.data as State).orders[0].name).toBe('Посуда');
  }, 15000);
});
