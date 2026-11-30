// Облачная синхронизация (src/sync.ts + src/merge.ts) против поддельного Supabase в памяти.
// Проверяем ТЗ §19.2 (синхронизация телефон ↔ компьютер), §19.3 (офлайн, конфликты
// без незаметной потери данных) и §22 сценарий 10 (офлайн-правки доходят до другого устройства).
//
// Как устроено:
// - «Сервер» — одна строка app_state (data хранится строкой JSON, version) и список app_backups.
//   При чтении ключи объектов переставляются как в Postgres jsonb (короткие раньше, затем по алфавиту).
// - «Устройство» — отдельный экземпляр модулей store + sync (vi.resetModules + import) со своим
//   localStorage и своим клиентом Supabase (vi.doMock на каждое устройство). Перед КАЖДЫМ действием
//   устройства подставляется его localStorage и его состояние сети (navigator.onLine).
// - «Другое устройство» в части тестов — прямая запись в поддельный сервер.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { State } from '../src/store';
import { stable } from '../src/merge';

// ---------------------------------------------------------------- поддельный сервер

type Row = { data: string; version: number; updated_at: string | null };
type PgError = { message: string; code: string; details: string; hint: string };
type HookFn = (device: string) => unknown;
type Hook = { fn: HookFn; times: number; device?: string };

const server = {
  row: null as Row | null,
  backups: [] as { id: number; reason: string; data: string; created_at: string }[],
  log: [] as { device: string; op: string }[],
  hooks: new Map<string, Hook[]>(),
  down: false, // сервер недоступен (сбой сети при navigator.onLine = true)
};

const byJsonbOrder = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
/** Как jsonb в Postgres: ключи объектов — по длине, затем по алфавиту; порядок массивов сохраняется. */
function jsonb(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(jsonb);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort(byJsonbOrder)) out[k] = jsonb((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}
const readServer = (): State => jsonb(JSON.parse(server.row!.data)) as State;
const serverTask = (id: string) => readServer().tasks.find((t) => t.id === id)!;

/** Точка вмешательства: before:/after: + head | download | insert | update. */
function hook(point: string, fn: HookFn, opts: { times?: number; device?: string } = {}) {
  const list = server.hooks.get(point) ?? [];
  list.push({ fn, times: opts.times ?? 1, device: opts.device });
  server.hooks.set(point, list);
}
async function runHooks(point: string, device: string) {
  for (const h of server.hooks.get(point) ?? []) {
    if (h.times <= 0 || (h.device && h.device !== device)) continue;
    h.times--;
    await h.fn(device);
  }
}

/** «Другое устройство» сохранило свою версию прямо на сервер. */
function otherDevice(change: (s: State) => void) {
  const s = readServer();
  change(s);
  server.row = { data: JSON.stringify(s), version: server.row!.version + 1, updated_at: new Date().toISOString() };
  server.log.push({ device: 'other', op: 'update' });
}

const pgErr = (message: string, code = ''): PgError => ({ message, code, details: '', hint: '' });

function makeClient(device: string) {
  const c = {
    device,
    alive: true, // устройство из прошлого теста «закрыто»: его таймеры и слушатели ничего не делают
    session: true,
    auth: {
      getSession: async () => ({ data: { session: c.alive && c.session ? { user: { id: 'u1' } } : null }, error: null }),
      signOut: async (_o?: unknown) => { c.session = false; return { error: null }; },
      signInWithPassword: async (_o?: unknown) => { c.session = true; return { data: { session: { user: { id: 'u1' } } }, error: null }; },
    },
    from: (table: string) => (table === 'app_state' ? appState : appBackups),
  };

  async function request<T extends { error: PgError | null }>(op: string, exec: () => T): Promise<T | { data: null; error: PgError }> {
    await Promise.resolve(); // ответ приходит асинхронно, как по сети
    if (!c.alive || !c.session) return { data: null, error: pgErr('JWT expired', 'PGRST301') };
    if (!navigator.onLine || server.down) {
      server.log.push({ device, op: op + ':network-error' });
      return { data: null, error: pgErr('TypeError: Failed to fetch') };
    }
    await runHooks('before:' + op, device);
    const res = exec();
    server.log.push({ device, op: res.error?.code ? `${op}:${res.error.code}` : op });
    await runHooks('after:' + op, device);
    return res;
  }

  const appState = {
    select: (_cols: string) => ({
      maybeSingle: () => request('head', () => ({ data: server.row ? { version: server.row.version } : null, error: null })),
      single: () => request('download', () => (server.row
        ? { data: { data: jsonb(JSON.parse(server.row.data)), version: server.row.version }, error: null }
        : { data: null, error: pgErr('JSON object requested, multiple (or no) rows returned', 'PGRST116') })),
    }),
    insert: (row: { data: unknown; version?: number }) => request('insert', () => {
      if (server.row) return { data: null, error: pgErr('duplicate key value violates unique constraint "app_state_pkey"', '23505') };
      server.row = { data: JSON.stringify(row.data), version: row.version ?? 1, updated_at: null };
      return { data: null, error: null };
    }),
    update: (patch: { data: unknown; version: number; updated_at?: string }) => ({
      eq: (col: 'version', val: number) => ({
        select: (_cols: string) => request('update', () => {
          if (!server.row || server.row[col] !== val) return { data: [] as { version: number }[], error: null };
          server.row = { data: JSON.stringify(patch.data), version: patch.version, updated_at: patch.updated_at ?? null };
          return { data: [{ version: server.row.version }], error: null };
        }),
      }),
    }),
  };

  const appBackups = {
    insert: (row: { reason: string; data: unknown }) => request('backup', () => {
      server.backups.push({ id: server.backups.length + 1, reason: row.reason, data: JSON.stringify(row.data), created_at: new Date().toISOString() });
      return { data: null, error: null };
    }),
    select: (_cols: string) => ({
      order: (_col: string, _o?: unknown) => ({
        limit: (n: number) => request('list-backups', () => ({
          data: [...server.backups].reverse().slice(0, n).map(({ id, reason, created_at }) => ({ id, reason, created_at })),
          error: null,
        })),
      }),
      eq: (_col: 'id', id: number) => ({
        single: () => request('load-backup', () => {
          const b = server.backups.find((x) => x.id === id);
          return b ? { data: { data: jsonb(JSON.parse(b.data)) }, error: null } : { data: null, error: pgErr('not found', 'PGRST116') };
        }),
      }),
    }),
  };

  return c;
}
type FakeClient = ReturnType<typeof makeClient>;
const clients: FakeClient[] = [];

// ---------------------------------------------------------------- устройства

class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

type AskOpts = { title: string; text?: string; ok: string; cancel?: string; danger?: boolean };
const askCalls: (AskOpts & { device: string })[] = [];
/** Ответ на окно: true — основная кнопка, false — вторая, null — окно закрыли. */
let askAnswer: boolean | null = true;

type Dev = {
  name: string;
  storage: MemStorage;
  online: boolean;
  client: FakeClient;
  store: typeof import('../src/store');
  sync: typeof import('../src/sync');
};

let onLine = true;
Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => onLine });

let active: Dev | null = null;
function use(d: Dev) {
  active = d;
  (globalThis as unknown as { localStorage: MemStorage }).localStorage = d.storage;
  onLine = d.online;
}

/** Выполнить действие «на устройстве»: его localStorage и его состояние сети. */
async function on<T>(d: Dev, fn: () => T | Promise<T>): Promise<T> {
  const prev = active;
  use(d);
  try { return await fn(); } finally { if (prev && prev !== d) use(prev); }
}

/** Новый экземпляр приложения. С storage — «перезапуск» того же устройства. */
async function openDevice(name: string, storage?: MemStorage, online = true): Promise<Dev> {
  const client = makeClient(name);
  clients.push(client);
  vi.doMock('../src/cloud', () => ({ supabase: client, AUTH_KEY: 'kontrol-postavok:auth', hasStoredSession: () => true }));
  vi.doMock('../src/ui/kit', () => ({
    ask: vi.fn(async (opts: AskOpts) => { askCalls.push({ device: name, ...opts }); return askAnswer; }),
  }));
  vi.resetModules();
  const d = { name, storage: storage ?? new MemStorage(), online, client } as Dev;
  use(d);
  d.store = await import('../src/store');
  d.sync = await import('../src/sync');
  if (!storage) d.store.wipeLocal(); // изоляция: чистое устройство
  return d;
}
async function reopen(d: Dev) {
  d.client.alive = false;
  return openDevice(d.name, d.storage, d.online);
}
const sync = (d: Dev) => on(d, () => d.sync.syncNow());
const setOnline = (d: Dev, v: boolean) => { d.online = v; if (active === d) onLine = v; };
const taskOf = (d: Dev, id: string) => d.store.getState().tasks.find((t) => t.id === id)!;
const requestsBy = (name: string, from = 0) => server.log.slice(from).filter((r) => r.device === name);
const writesBy = (name: string, from = 0) => requestsBy(name, from).filter((r) => r.op === 'insert' || r.op === 'update');

const orderInput = (name: string) => ({
  name, novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: null, discount: false, advance: null, deposit: null,
});
function seed(d: Dev, label = 'Контейнер 1') {
  return on(d, () => {
    const c = d.store.addContainer('MSKU-' + label, label);
    const o = d.store.addOrder(c, orderInput('Заказ · ' + label), 'Комментарий к заказу');
    const tasks = d.store.orderTasks(d.store.getState(), o);
    return { c, o, t1: tasks[0].id, t2: tasks[1].id, t3: tasks[2].id };
  });
}
async function twoDevicesSynced() {
  const A = await openDevice('A');
  const ids = await seed(A);
  await sync(A);
  const B = await openDevice('B');
  await sync(B);
  return { A, B, ...ids };
}
/** Все локальные резервные копии обоих устройств. */
async function allLocalBackups(...devs: Dev[]) {
  const out: { device: string; reason: string; data: State }[] = [];
  for (const d of devs) for (const b of await on(d, () => d.store.listBackups())) out.push({ device: d.name, reason: b.reason, data: b.data });
  return out;
}

beforeEach(() => {
  server.row = null;
  server.backups = [];
  server.log = [];
  server.hooks.clear();
  server.down = false;
  for (const c of clients) c.alive = false;
  askCalls.length = 0;
  askAnswer = true;
  onLine = true;
});
afterEach(() => { vi.useRealTimers(); });

// ================================================================ ТЗ §19.2

describe('ТЗ §19.2: синхронизация между двумя устройствами', () => {
  it('пустой сервер: первое устройство загружает свои данные (версия 1)', async () => {
    const A = await openDevice('A');
    await seed(A);
    expect(A.sync.hasUnsynced()).toBe(true);
    await sync(A);
    expect(server.row?.version).toBe(1);
    expect(stable(readServer())).toBe(stable(A.store.getState()));
    expect(A.sync.hasUnsynced()).toBe(false);
    expect(askCalls).toHaveLength(0);
  });

  it('новое устройство скачивает данные и не перезаписывает сервер (порядок ключей jsonb — не изменение)', async () => {
    const { A, B } = await twoDevicesSynced();
    // Самопроверка стенда: сервер действительно отдаёт ключи в другом порядке, чем на устройстве.
    expect(Object.keys(readServer())).not.toEqual(Object.keys(A.store.getState()));
    expect(Object.keys(readServer().tasks[0])).not.toEqual(Object.keys(A.store.getState().tasks[0]));
    expect(B.store.getState()).toEqual(readServer());
    expect(stable(B.store.getState())).toBe(stable(A.store.getState()));
    expect(B.store.getState().tasks).toHaveLength(19);
    expect(server.row?.version).toBe(1);
    expect(writesBy('B')).toHaveLength(0);
    expect(B.sync.hasUnsynced()).toBe(false);
    expect(askCalls).toHaveLength(0);
  });

  it('пример из ТЗ: срок изменили на телефоне — на компьютере после синхронизации виден новый срок (и обратно)', async () => {
    const { A: phone, B: computer, t1, t2 } = await twoDevicesSynced();
    await on(phone, () => phone.store.setTaskDue(t1, '2026-12-05'));
    await sync(phone);
    await sync(computer);
    expect(taskOf(computer, t1).due).toBe('2026-12-05');
    expect(computer.store.dueOf(taskOf(computer, t1), computer.store.getState())).toBe('2026-12-05');

    await on(computer, () => computer.store.toggleTask(t2));
    await sync(computer);
    await sync(phone);
    expect(taskOf(phone, t2).done).toBe(true);
    expect(phone.store.getState()).toEqual(computer.store.getState());
    expect(askCalls).toHaveLength(0);
  });

  it('разные действия (транспорт + история, архив, корзина, своя задача, комментарии) доходят до другого устройства', async () => {
    const { A, B, c, o, t3 } = await twoDevicesSynced();
    let custom = '';
    await on(A, () => {
      A.store.setTransport(c, 'eta', '2026-12-20');
      A.store.setTransport(c, 'freight', { amount: 3200, cur: 'USD' });
      A.store.deleteTask(t3);
      custom = A.store.addCustomTask(o, 'Своя задача', 'extra', '2026-12-01', 'Коммент к своей задаче');
      A.store.setArchived(c, true);
    });
    await sync(A);
    await sync(B);
    const s = B.store.getState();
    expect(s.containers[0].transport.eta).toBe('2026-12-20');
    expect(s.containers[0].transport.freight).toEqual({ amount: 3200, cur: 'USD' });
    expect(s.containers[0].archived).toBe(true);
    expect(s.transportHistory.map((h) => h.field)).toEqual(['eta', 'freight']);
    expect(B.store.trashItems(s).map((x) => x.id)).toEqual([t3]);
    expect(taskOf(B, custom).title).toBe('Своя задача');
    expect(s.comments.some((x) => x.targetId === custom)).toBe(true);
    expect(s).toEqual(A.store.getState());
  });
});

// ================================================================ ТЗ §19.3 и §22 сценарий 10

describe('ТЗ §19.3 и §22 сценарий 10: работа без интернета', () => {
  it('офлайн: статус, комментарий и срок сохраняются локально (и после перезапуска), после подключения доходят до другого устройства', async () => {
    const { A, B, t1, t2 } = await twoDevicesSynced();
    const v0 = server.row!.version;

    setOnline(A, false);
    await on(A, () => {
      A.store.toggleTask(t1);
      A.store.addComment('task', t1, 'Комментарий без интернета');
      A.store.setTaskDue(t2, '2026-12-03');
    });
    const mark = server.log.length;
    await sync(A);
    expect(requestsBy('A', mark)).toHaveLength(0); // без сети запросов нет
    expect(server.row!.version).toBe(v0);
    expect(A.sync.hasUnsynced()).toBe(true);

    // Приложение закрыли и открыли снова — интернета всё ещё нет.
    const A2 = await reopen(A);
    expect(taskOf(A2, t1).done).toBe(true);
    expect(taskOf(A2, t2).due).toBe('2026-12-03');
    expect(A2.store.getState().comments.map((x) => x.text)).toContain('Комментарий без интернета');
    expect(A2.sync.hasUnsynced()).toBe(true);

    setOnline(A2, true);
    await sync(A2);
    expect(A2.sync.hasUnsynced()).toBe(false);

    await sync(B);
    expect(taskOf(B, t1).done).toBe(true);
    expect(taskOf(B, t1).doneAt).toBe(taskOf(A2, t1).doneAt);
    expect(taskOf(B, t1).history).toHaveLength(1);
    expect(taskOf(B, t2).due).toBe('2026-12-03');
    expect(B.store.getState().comments.filter((x) => x.targetId === t1).map((x) => x.text)).toEqual(['Комментарий без интернета']);
    expect(B.store.getState()).toEqual(A2.store.getState());
    expect(askCalls).toHaveLength(0);
  });

  it('сбой сети посреди синхронизации: правка остаётся на устройстве и уходит при следующей попытке', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.renameTask(t1, 'Переименовано при плохой связи'));
    server.down = true;
    await expect(sync(A)).resolves.toBeUndefined();
    expect(A.sync.hasUnsynced()).toBe(true);
    expect(serverTask(t1).title).not.toBe('Переименовано при плохой связи');
    expect(taskOf(A, t1).title).toBe('Переименовано при плохой связи');

    server.down = false;
    await sync(A);
    await sync(B);
    expect(taskOf(B, t1).title).toBe('Переименовано при плохой связи');
    expect(A.sync.hasUnsynced()).toBe(false);
  });
});

// ================================================================ автоматический запуск

describe('ТЗ §19.2–19.3: синхронизация запускается сама, без кнопки (startSync)', () => {
  const tick = (d: Dev, ms: number) => on(d, () => vi.advanceTimersByTimeAsync(ms));
  async function startAuto(d: Dev) {
    vi.useFakeTimers();
    await on(d, () => d.sync.startSync());
    await tick(d, 0);
  }

  it('локальная правка сама уходит на сервер', async () => {
    const A = await openDevice('A');
    const { t1 } = await seed(A);
    await startAuto(A);
    expect(server.row?.version).toBe(1);
    await on(A, () => A.store.setTaskDue(t1, '2026-12-05'));
    await tick(A, 2_000);
    expect(serverTask(t1).due).toBe('2026-12-05');
    expect(A.sync.hasUnsynced()).toBe(false);
  });

  it('после восстановления интернета офлайн-правки уходят сами (событие online), без сети запросов нет', async () => {
    const A = await openDevice('A');
    const { t1, t2 } = await seed(A);
    await startAuto(A);
    const v1 = server.row!.version;

    setOnline(A, false);
    await on(A, () => {
      window.dispatchEvent(new Event('offline'));
      A.store.toggleTask(t1);
      A.store.addComment('task', t1, 'офлайн-комментарий');
      A.store.setTaskDue(t2, '2026-12-03');
    });
    const mark = server.log.length;
    await tick(A, 65_000); // отложенная отправка + три круга опроса без сети
    expect(requestsBy('A', mark)).toHaveLength(0);
    expect(server.row!.version).toBe(v1);
    expect(A.sync.hasUnsynced()).toBe(true);

    setOnline(A, true);
    await on(A, () => { window.dispatchEvent(new Event('online')); });
    await tick(A, 50);
    const s = readServer();
    expect(s.tasks.find((t) => t.id === t1)!.done).toBe(true);
    expect(s.tasks.find((t) => t.id === t2)!.due).toBe('2026-12-03');
    expect(s.comments.map((x) => x.text)).toContain('офлайн-комментарий');
    expect(A.sync.hasUnsynced()).toBe(false);

    // Другое устройство открывают позже — правки уже там.
    A.client.alive = false;
    vi.useRealTimers();
    const B = await openDevice('B');
    await sync(B);
    expect(taskOf(B, t1).done).toBe(true);
    expect(taskOf(B, t2).due).toBe('2026-12-03');
    expect(B.store.getState().comments.map((x) => x.text)).toContain('офлайн-комментарий');
  });

  it('правки с другого устройства появляются сами: при возврате в приложение и опросом раз в 20 с', async () => {
    const A = await openDevice('A');
    const { t1, t2 } = await seed(A);
    await startAuto(A);

    otherDevice((s) => { s.tasks.find((t) => t.id === t1)!.due = '2026-12-07'; });
    await on(A, () => { document.dispatchEvent(new Event('visibilitychange')); });
    await tick(A, 10);
    expect(taskOf(A, t1).due).toBe('2026-12-07');

    otherDevice((s) => { s.tasks.find((t) => t.id === t2)!.title = 'Обновлено на телефоне'; });
    await tick(A, 21_000);
    expect(taskOf(A, t2).title).toBe('Обновлено на телефоне');
    expect(A.sync.hasUnsynced()).toBe(false);
    expect(askCalls).toHaveLength(0);
  });

  it('конфликт после восстановления сети: пользователь предупреждён, версия другого устройства — в резервных копиях на сервере', async () => {
    const A = await openDevice('A');
    const { t1 } = await seed(A);
    await startAuto(A);

    setOnline(A, false);
    await on(A, () => A.store.renameTask(t1, 'Версия компьютера'));
    await tick(A, 2_000);
    otherDevice((s) => { s.tasks.find((t) => t.id === t1)!.title = 'Версия телефона'; });

    setOnline(A, true);
    await on(A, () => { window.dispatchEvent(new Event('online')); });
    await tick(A, 50);

    expect(askCalls.filter((x) => x.device === 'A')).toHaveLength(1);
    expect(serverTask(t1).title).toBe(taskOf(A, t1).title);
    const copies = server.backups.filter((b) => b.reason === 'Версия с другого устройства');
    expect(copies).toHaveLength(1);
    const list = await on(A, () => A.sync.listServerBackups());
    expect(list.map((b) => b.reason)).toContain('Версия с другого устройства');
    const data = await on(A, () => A.sync.loadServerBackup(copies[0].id));
    expect(data.tasks.find((t) => t.id === t1)!.title).toBe('Версия телефона');
  });
});

// ================================================================ конфликты

describe('ТЗ §19.3: правки на двух устройствах до синхронизации — без незаметной потери данных', () => {
  it('разные объекты на A и B: обе правки сохраняются, устройства сходятся к одинаковым данным, ложных конфликтов нет', async () => {
    const { A, B, c, t1, t2 } = await twoDevicesSynced();
    setOnline(A, false);
    await on(A, () => {
      A.store.toggleTask(t1);
      A.store.addComment('task', t1, 'Комментарий с A');
    });
    await on(B, () => {
      B.store.renameTask(t2, 'Переименовано на B');
      B.store.setTransport(c, 'eta', '2026-12-20');
      B.store.addComment('task', t1, 'Комментарий с B');
    });
    await sync(B); // B успел первым
    setOnline(A, true);
    await sync(A); // A сливает свою версию с серверной
    await sync(B); // B получает результат

    const s = readServer();
    expect(s.tasks.find((t) => t.id === t1)!.done).toBe(true);
    expect(s.tasks.find((t) => t.id === t2)!.title).toBe('Переименовано на B');
    expect(s.containers.find((x) => x.id === c)!.transport.eta).toBe('2026-12-20');
    expect(s.transportHistory).toHaveLength(1);
    expect(s.comments.filter((x) => x.targetId === t1).map((x) => x.text).sort()).toEqual(['Комментарий с A', 'Комментарий с B']);
    expect(s.tasks).toHaveLength(19);
    expect(A.store.getState()).toEqual(s);
    expect(B.store.getState()).toEqual(s);
    expect(stable(A.store.getState())).toBe(stable(B.store.getState()));
    expect(askCalls).toHaveLength(0);
    expect((await allLocalBackups(A, B)).filter((b) => b.reason === 'Версия с другого устройства')).toHaveLength(0);
    // Самопроверка стенда: каждое устройство писало только в свой localStorage.
    expect(JSON.parse(A.storage.getItem('kontrol-postavok:v1')!)).toEqual(A.store.getState());
    expect(JSON.parse(B.storage.getItem('kontrol-postavok:v1')!)).toEqual(B.store.getState());
  });

  it('после схождения повторные синхронизации ничего не пишут (нет «пинг-понга» версий)', async () => {
    const { A, B, t1, t2 } = await twoDevicesSynced();
    await on(A, () => A.store.toggleTask(t1));
    await on(B, () => B.store.renameTask(t2, 'B'));
    await sync(A);
    await sync(B);
    await sync(A);
    const v = server.row!.version;
    const mark = server.log.length;
    for (let i = 0; i < 3; i++) { await sync(A); await sync(B); }
    expect(server.row!.version).toBe(v);
    expect(writesBy('A', mark)).toHaveLength(0);
    expect(writesBy('B', mark)).toHaveLength(0);
    expect(A.sync.hasUnsynced()).toBe(false);
    expect(B.sync.hasUnsynced()).toBe(false);
  });

  it('одна задача изменена на обоих устройствах: одна версия остаётся, вторая — в резервной копии, пользователь предупреждён', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.renameTask(t1, 'Версия A'));
    await on(B, () => B.store.renameTask(t1, 'Версия B'));
    await sync(A);
    await sync(B);
    await sync(A);

    const kept = serverTask(t1).title;
    expect(['Версия A', 'Версия B']).toContain(kept);
    expect(taskOf(A, t1).title).toBe(kept);
    expect(taskOf(B, t1).title).toBe(kept);
    const other = kept === 'Версия A' ? 'Версия B' : 'Версия A';

    expect(askCalls).toHaveLength(1); // конфликт не молчаливый, и предупреждение не повторяется
    const copy =(await allLocalBackups(A, B)).find((b) => b.data.tasks.some((t) => t.id === t1 && t.title === other));
    expect(copy, 'вторая версия должна быть в резервных копиях').toBeDefined();

    // Её можно восстановить.
    const holder = copy!.device === 'A' ? A : B;
    await on(holder, () => holder.store.restoreData(copy!.data));
    expect(taskOf(holder, t1).title).toBe(other);
  });

  it('одна задача, разные поля (A — статус, B — срок): ни одна правка не пропадает незаметно', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.toggleTask(t1));
    await on(B, () => B.store.setTaskDue(t1, '2026-12-10'));
    await sync(A);
    await sync(B);
    await sync(A);

    const live = serverTask(t1);
    expect(taskOf(A, t1)).toEqual(live);
    expect(taskOf(B, t1)).toEqual(live);
    const copies = await allLocalBackups(A, B);
    const restorable = (pred: (t: State['tasks'][number]) => boolean) =>
      copies.some((b) => b.data.tasks.some((t) => t.id === t1 && pred(t)));
    if (!live.done) {
      expect(askCalls.length, 'статус с A потерян — нужно предупреждение').toBeGreaterThan(0);
      expect(restorable((t) => t.done), 'статус с A должен быть в резервной копии').toBe(true);
    }
    if (live.due !== '2026-12-10') {
      expect(askCalls.length, 'срок с B потерян — нужно предупреждение').toBeGreaterThan(0);
      expect(restorable((t) => t.due === '2026-12-10'), 'срок с B должен быть в резервной копии').toBe(true);
    }
  });

  it('задачу удалили навсегда на одном устройстве, а на другом в это время изменили — правка не пропадает', async () => {
    const { A, B, t3 } = await twoDevicesSynced();
    await on(A, () => {
      A.store.deleteTask(t3);
      A.store.purgeItem({ type: 'task', id: t3, title: '', sub: '', at: Date.now() });
    });
    await on(B, () => B.store.renameTask(t3, 'Нужная правка'));
    await sync(A);
    await sync(B);
    await sync(A);
    const alive = readServer().tasks.find((t) => t.id === t3);
    if (alive?.title !== 'Нужная правка') {
      expect(askCalls.length).toBeGreaterThan(0);
      expect((await allLocalBackups(A, B)).some((b) => b.data.tasks.some((t) => t.id === t3 && t.title === 'Нужная правка'))).toBe(true);
    }
    expect(A.store.getState()).toEqual(readServer());
    expect(B.store.getState()).toEqual(readServer());
  });
});

// ================================================================ гонки и устойчивость

describe('Синхронизация: гонки, отсутствие зацикливания, hasUnsynced, выход', () => {
  it('гонка первой загрузки (23505): оба устройства стартуют с пустым сервером — сохраняются данные обоих', async () => {
    const A = await openDevice('A');
    const a = await seed(A, 'Контейнер A');
    const B = await openDevice('B');
    const b = await seed(B, 'Контейнер B');
    // A проверил: на сервере пусто. В этот момент B успевает загрузить свои данные.
    hook('after:head', () => sync(B), { device: 'A' });
    await sync(A);
    expect(requestsBy('A').map((r) => r.op)).toContain('insert:23505');
    await sync(B);

    const s = readServer();
    expect(s.containers.map((x) => x.name).sort()).toEqual(['Контейнер A', 'Контейнер B']);
    expect(s.tasks.filter((t) => t.orderId === a.o)).toHaveLength(19);
    expect(s.tasks.filter((t) => t.orderId === b.o)).toHaveLength(19);
    expect(s.comments).toHaveLength(2);
    expect(A.store.getState()).toEqual(s);
    expect(B.store.getState()).toEqual(s);
    expect(askCalls).toHaveLength(0);
  });

  it('гонка записи: другое устройство сохранило между проверкой версии и записью — правки обоих сохраняются', async () => {
    const A = await openDevice('A');
    const { t1, t2 } = await seed(A);
    await sync(A);
    await on(A, () => A.store.toggleTask(t1));
    hook('before:update', () => otherDevice((s) => { s.tasks.find((t) => t.id === t2)!.title = 'С другого устройства'; }), { device: 'A' });
    await sync(A);
    expect(serverTask(t1).done).toBe(true);
    expect(serverTask(t2).title).toBe('С другого устройства');
    expect(taskOf(A, t1).done).toBe(true);
    expect(taskOf(A, t2).title).toBe('С другого устройства');
    expect(A.sync.hasUnsynced()).toBe(false);
    expect(askCalls).toHaveLength(0);
  });

  it('нет бесконечного цикла: сервер меняется при каждой попытке записи — syncNow завершается, потом всё сходится без потерь', async () => {
    const A = await openDevice('A');
    const { t1, o } = await seed(A);
    await sync(A);
    await on(A, () => A.store.toggleTask(t1));
    let n = 0;
    hook('before:update', () => otherDevice((s) => {
      n++;
      s.comments.push({ id: 'other-' + n, targetType: 'order', targetId: o, text: 'с другого устройства ' + n, createdAt: Date.now(), editedAt: null });
    }), { device: 'A', times: Infinity });

    const mark = server.log.length;
    const outcome = await Promise.race([
      sync(A).then(() => 'завершилась'),
      new Promise((r) => setTimeout(() => r('зависла'), 3_000)),
    ]);
    expect(outcome).toBe('завершилась');
    expect(requestsBy('A', mark).length).toBeLessThanOrEqual(20);

    server.hooks.clear();
    await sync(A);
    const s = readServer();
    expect(s.tasks.find((t) => t.id === t1)!.done).toBe(true);
    expect(s.comments.filter((x) => x.id.startsWith('other-'))).toHaveLength(n);
    expect(A.store.getState()).toEqual(s);
    expect(askCalls).toHaveLength(0);
  });

  it('hasUnsynced() точно показывает, есть ли неотправленные правки', async () => {
    const A = await openDevice('A');
    const { t1, t2 } = await seed(A);
    expect(A.sync.hasUnsynced()).toBe(true); // данные ещё ни разу не отправлены
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(false);

    await on(A, () => A.store.toggleTask(t1));
    expect(A.sync.hasUnsynced()).toBe(true);
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(false);

    setOnline(A, false);
    await on(A, () => A.store.setTaskDue(t2, '2026-12-01'));
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(true);
    setOnline(A, true);
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(false);

    otherDevice((s) => { s.tasks.find((t) => t.id === t2)!.title = 'Чужая правка'; });
    expect(A.sync.hasUnsynced()).toBe(false); // своих неотправленных правок нет
    await sync(A);
    expect(taskOf(A, t2).title).toBe('Чужая правка');
    expect(A.sync.hasUnsynced()).toBe(false);

    server.down = true;
    await on(A, () => A.store.renameTask(t1, 'Без связи'));
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(true);
    server.down = false;
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(false);

    const A2 = await reopen(A); // после перезапуска — та же оценка
    expect(A2.sync.hasUnsynced()).toBe(false);
  });

  it('правка во время отправки на сервер не теряется: уходит следующей синхронизацией', async () => {
    const { A, B, t1, t2 } = await twoDevicesSynced();
    await on(A, () => A.store.toggleTask(t1));
    hook('after:update', () => { A.store.renameTask(t2, 'Пока шла отправка'); }, { device: 'A' });
    await sync(A);
    expect(A.sync.hasUnsynced()).toBe(true);
    await sync(A);
    await sync(B);
    expect(taskOf(B, t1).done).toBe(true);
    expect(taskOf(B, t2).title).toBe('Пока шла отправка');
  });

  it('правка, сделанная пока скачивается новая версия с сервера, не затирается', async () => {
    const { A, B, o, t1, t2, t3 } = await twoDevicesSynced();
    const [, , , t4, t5] = A.store.orderTasks(A.store.getState(), o).map((t) => t.id);

    // 1) Своих правок на A нет (ветка «просто скачать»). Пока ответ сервера «в пути»,
    //    пользователь на A отмечает задачу.
    await on(B, () => B.store.renameTask(t2, 'Правка с B'));
    await sync(B);
    hook('after:download', () => { A.store.toggleTask(t1); }, { device: 'A' });
    await sync(A);
    await sync(A); // следующая синхронизация (как по таймеру после правки)

    // 2) На A есть своя правка (ветка «слить»), и ещё одна делается во время скачивания.
    await on(B, () => B.store.renameTask(t5, 'Ещё правка с B'));
    await sync(B);
    await on(A, () => A.store.renameTask(t4, 'Правка A до синхронизации'));
    hook('after:download', () => { A.store.addComment('task', t3, 'Комментарий во время скачивания'); }, { device: 'A' });
    await sync(A);
    await sync(A);
    await sync(B);

    expect({
      remoteEditsArrivedOnA: taskOf(A, t2).title === 'Правка с B' && taskOf(A, t5).title === 'Ещё правка с B',
      editBeforeSyncKept: serverTask(t4).title === 'Правка A до синхронизации',
      toggleDuringDownloadKeptOnA: taskOf(A, t1).done,
      toggleDuringDownloadOnServer: serverTask(t1).done,
      commentDuringDownloadKeptOnA: A.store.getState().comments.some((x) => x.text === 'Комментарий во время скачивания'),
      commentDuringDownloadOnServer: readServer().comments.some((x) => x.text === 'Комментарий во время скачивания'),
    }).toEqual({
      remoteEditsArrivedOnA: true,
      editBeforeSyncKept: true,
      toggleDuringDownloadKeptOnA: true,
      toggleDuringDownloadOnServer: true,
      commentDuringDownloadKeptOnA: true,
      commentDuringDownloadOnServer: true,
    });
    expect(askCalls).toHaveLength(0); // потеря молчаливая: ни предупреждения...
    expect((await allLocalBackups(A, B)).filter((b) => b.reason === 'Версия с другого устройства')).toHaveLength(0); // ...ни копии
  });

  it('выход (forgetBase + wipeLocal) и повторный вход: данные скачиваются заново, сервер не затирается', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.renameTask(t1, 'Последняя правка перед выходом'));
    // Как logout() в src/screens/Other.tsx: syncNow → (подтверждение) → signOut → forgetBase → wipeLocal.
    await on(A, async () => {
      await A.sync.syncNow();
      await A.client.auth.signOut({ scope: 'local' });
      A.sync.forgetBase();
      A.store.wipeLocal();
    });
    const v = server.row!.version;
    const snapshot = server.row!.data;
    expect(A.store.getState().containers).toHaveLength(0);
    expect(await on(A, () => A.store.listBackups())).toHaveLength(0);
    await sync(A); // без входа ничего не отправляется
    expect(server.row!.data).toBe(snapshot);

    await on(A, () => A.client.auth.signInWithPassword({ password: 'x' }));
    await sync(A);
    expect(A.store.getState()).toEqual(readServer());
    expect(taskOf(A, t1).title).toBe('Последняя правка перед выходом');
    expect(server.row!.version).toBe(v);
    await sync(B);
    expect(taskOf(B, t1).title).toBe('Последняя правка перед выходом');
    expect(askCalls).toHaveLength(0);
  });

  it('выход, пока предыдущая синхронизация ещё не получила ответ сервера, не приводит к стиранию данных на сервере после повторного входа', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.renameTask(t1, 'Правка перед выходом'));

    let release!: () => void;
    const slowResponse = new Promise<void>((r) => { release = r; });
    let reached!: () => void;
    const requestSent = new Promise<void>((r) => { reached = r; });
    hook('after:update', async () => { reached(); await slowResponse; }, { device: 'A' });

    const inFlight = sync(A); // синхронизация уже идёт (таймер после правки), сеть медленная
    await requestSent; // сервер принял запись, ответ ещё не пришёл
    await on(A, async () => { // пользователь подтвердил «Выйти» (как logout() в Other.tsx)
      await A.sync.syncNow();
      await A.client.auth.signOut({ scope: 'local' });
      A.sync.forgetBase();
      A.store.wipeLocal();
    });
    release();
    await inFlight;

    const baseResurrected = A.storage.getItem('kontrol-postavok:sync-base') !== null; // forgetBase() уже был вызван

    await on(A, () => A.client.auth.signInWithPassword({ password: 'x' })); // снова вошли
    await sync(A);
    const serverAfterRelogin = readServer();
    await sync(B); // второе устройство синхронизируется как обычно
    expect({
      baseResurrectedAfterLogout: baseResurrected,
      serverContainers: serverAfterRelogin.containers.length,
      serverTasks: serverAfterRelogin.tasks.length,
      deviceAContainers: A.store.getState().containers.length,
      deviceBContainers: B.store.getState().containers.length,
    }).toEqual({
      baseResurrectedAfterLogout: false,
      serverContainers: 1,
      serverTasks: 19,
      deviceAContainers: 1,
      deviceBContainers: 1,
    });
  });
});

// ================================================================ исправления: выход, защита от стирания, слияние

const BASE_KEY = 'kontrol-postavok:sync-base';
const STATE_KEY = 'kontrol-postavok:v1';
const later = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
/** Объекты, у которых нет родителя (экраны на таких падают). */
function orphans(s: State) {
  const has = (list: { id: string }[], id: string) => list.some((x) => x.id === id);
  const out: string[] = [];
  for (const o of s.orders) if (!has(s.containers, o.containerId)) out.push('order ' + o.id);
  for (const t of s.tasks) if (!has(s.orders, t.orderId)) out.push('task ' + t.id);
  for (const h of s.transportHistory) if (!has(s.containers, h.containerId)) out.push('history ' + h.id);
  for (const c of s.comments) {
    const list = c.targetType === 'container' ? s.containers : c.targetType === 'order' ? s.orders : s.tasks;
    if (!has(list, c.targetId)) out.push('comment ' + c.id);
  }
  return out;
}
/** Блокирует ответ сервера на запрос устройства, пока не вызван release(). */
function holdResponse(point: string, device: string) {
  let release!: () => void;
  const slow = new Promise<void>((r) => { release = r; });
  let reached!: () => void;
  const sent = new Promise<void>((r) => { reached = r; });
  hook(point, async () => { reached(); await slow; }, { device });
  return { sent, release };
}
async function twoContainersSynced(n = 2) {
  const A = await openDevice('A');
  const ids = [];
  for (let i = 1; i <= n; i++) ids.push(await seed(A, 'Контейнер ' + i));
  await sync(A);
  const B = await openDevice('B');
  await sync(B);
  return { A, B, ids };
}

describe('Выход на устройстве: logout()', () => {
  it('ждёт идущую отправку, не возвращает базу, очищает устройство; после входа данные скачиваются, сервер цел', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.renameTask(t1, 'Правка перед выходом'));
    const { sent, release } = holdResponse('after:update', 'A');
    use(A); // обе операции идут «на устройстве A»: стенд не должен переключать хранилище между ними
    const inFlight = sync(A);
    await sent;
    let finished = false;
    const out = on(A, () => A.sync.logout()).then(() => { finished = true; });
    await later(30);
    expect(finished, 'выход ждёт, пока идущая синхронизация получит ответ').toBe(false);
    release();
    await out;
    await inFlight;

    expect(A.storage.getItem(BASE_KEY)).toBeNull();
    expect(A.storage.getItem(STATE_KEY)).toBeNull();
    expect(A.store.getState().containers).toHaveLength(0);
    expect(A.client.session).toBe(false);
    expect(serverTask(t1).title).toBe('Правка перед выходом'); // отправка, начатая до выхода, дошла
    const v = server.row!.version;
    const snapshot = server.row!.data;
    await sync(A); // без входа ничего не отправляется
    expect(server.row!.data).toBe(snapshot);

    await on(A, () => A.client.auth.signInWithPassword({ password: 'x' }));
    const mark = server.log.length;
    await sync(A);
    expect(writesBy('A', mark)).toHaveLength(0);
    expect(server.row!.version).toBe(v);
    expect(A.store.getState()).toEqual(readServer());
    expect(taskOf(A, t1).title).toBe('Правка перед выходом');
    await sync(B);
    expect(taskOf(B, t1).title).toBe('Правка перед выходом');
    expect(B.store.getState().tasks).toHaveLength(19);
    expect(askCalls).toHaveLength(0);
  });

  it('выход в другой вкладке (база стёрта): здесь база тоже забывается, а ответ идущей синхронизации её не возвращает', async () => {
    const A = await openDevice('A');
    const { t1 } = await seed(A);
    await sync(A);
    await on(A, () => A.store.renameTask(t1, 'Правка'));
    const { sent, release } = holdResponse('after:update', 'A');
    const inFlight = sync(A);
    await sent;
    // Другая вкладка: «Выйти» — база и данные стёрты, браузер присылает событие storage.
    A.storage.removeItem(BASE_KEY);
    await on(A, () => { window.dispatchEvent(new StorageEvent('storage', { key: BASE_KEY })); });
    release();
    await inFlight;
    expect(A.storage.getItem(BASE_KEY)).toBeNull();
    expect(A.sync.hasUnsynced()).toBe(true);
  });
});

describe('Защита от стирания данных на сервере', () => {
  it('данные устройства пропали, а база осталась (сервер не менялся): ничего не отправляется, данные скачиваются', async () => {
    const { A, t1 } = await twoDevicesSynced();
    const v = server.row!.version;
    const snapshot = server.row!.data;
    await on(A, () => A.store.wipeLocal());
    const mark = server.log.length;
    await sync(A);
    expect(writesBy('A', mark)).toHaveLength(0);
    expect(server.row!.version).toBe(v);
    expect(server.row!.data).toBe(snapshot);
    expect(A.store.getState().tasks).toHaveLength(19);
    expect(taskOf(A, t1)).toEqual(serverTask(t1));
    expect(A.sync.hasUnsynced()).toBe(false);
  });

  it('то же, когда на сервере уже новая версия с другого устройства: пустое не отправляется, приходят данные с правкой', async () => {
    const { A, t1 } = await twoDevicesSynced();
    otherDevice((s) => { s.tasks.find((t) => t.id === t1)!.title = 'С телефона'; });
    const v = server.row!.version;
    await on(A, () => A.store.wipeLocal());
    const mark = server.log.length;
    await sync(A);
    await sync(A);
    expect(writesBy('A', mark)).toHaveLength(0);
    expect(server.row!.version).toBe(v);
    expect(readServer().tasks).toHaveLength(19);
    expect(taskOf(A, t1).title).toBe('С телефона');
    expect(A.store.getState().tasks).toHaveLength(19);
    expect(askCalls).toHaveLength(0); // это не конфликт: устройство просто получает данные
  });

  it('пустое устройство при пустом сервере ничего не создаёт; первая запись появляется вместе с данными', async () => {
    const A = await openDevice('A');
    await sync(A);
    expect(server.row).toBeNull();
    expect(requestsBy('A').map((r) => r.op)).not.toContain('insert');
    await seed(A);
    await sync(A);
    expect(server.row?.version).toBe(1);
    expect(readServer().tasks).toHaveLength(19);
  });

  it('отправка, в которой пропадает больше половины объектов, сначала сохраняет на сервере копию прежних данных', async () => {
    const { A, ids } = await twoContainersSynced(3);
    const before = readServer();
    await on(A, () => {
      for (const x of ids.slice(0, 2)) A.store.purgeItem({ type: 'container', id: x.c, title: '', sub: '', at: Date.now() });
    });
    await sync(A);
    const copy = server.backups.find((b) => b.reason === 'Перед большим удалением');
    expect(copy, 'копия перед большим удалением').toBeDefined();
    expect(stable(JSON.parse(copy!.data))).toBe(stable(before));
    expect(readServer().containers).toHaveLength(1);
  });

  it('обычное окончательное удаление (меньше половины) копию «перед большим удалением» не делает', async () => {
    const { A, ids } = await twoContainersSynced(3);
    await on(A, () => A.store.purgeItem({ type: 'container', id: ids[0].c, title: '', sub: '', at: Date.now() }));
    await sync(A);
    expect(server.backups.filter((b) => b.reason === 'Перед большим удалением')).toHaveLength(0);
    expect(readServer().containers).toHaveLength(2);
  });
});

describe('Слияние по полям и целостность (через синхронизацию)', () => {
  it('одна задача: статус на A, срок на B — обе правки и история на обоих устройствах, без предупреждения', async () => {
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.toggleTask(t1));
    await on(B, () => B.store.setTaskDue(t1, '2026-12-10'));
    await sync(A);
    await sync(B);
    await sync(A);
    const live = serverTask(t1);
    expect(live.done).toBe(true);
    expect(live.due).toBe('2026-12-10');
    expect(live.history).toHaveLength(1);
    expect(taskOf(A, t1)).toEqual(live);
    expect(taskOf(B, t1)).toEqual(live);
    expect(askCalls).toHaveLength(0);
  });

  it('контейнер удалили навсегда на B, а на A (без связи) в нём отметили задачу — контейнер со всем содержимым возвращается, предупреждение одно', async () => {
    const { A, B, ids } = await twoContainersSynced();
    const k1 = ids[0];
    setOnline(A, false);
    await on(A, () => A.store.toggleTask(k1.t1));
    await on(B, () => {
      B.store.deleteContainer(k1.c);
      B.store.purgeItem({ type: 'container', id: k1.c, title: '', sub: '', at: Date.now() });
    });
    await sync(B);
    expect(readServer().containers).toHaveLength(1);
    setOnline(A, true);
    await sync(A);
    await sync(B);

    const s = readServer();
    expect(orphans(s)).toEqual([]);
    expect(s.containers).toHaveLength(2);
    expect(s.orders).toHaveLength(2);
    expect(s.tasks).toHaveLength(38);
    expect(s.comments).toHaveLength(2);
    expect(s.tasks.find((t) => t.id === k1.t1)!.done).toBe(true);
    expect(A.store.getState()).toEqual(s);
    expect(B.store.getState()).toEqual(s);
    expect(askCalls.filter((x) => x.device === 'A')).toHaveLength(1);
    const copy = (await allLocalBackups(A)).find((b) => b.reason === 'Версия с другого устройства');
    expect(copy?.data.containers.some((c) => c.id === k1.c)).toBe(false); // версия B (без контейнера) — в копиях
  });

  it('контейнер восстановили из корзины на A (без связи), а на B удалили навсегда — он остаётся с заказом, задачами и комментарием', async () => {
    const { A, B, ids } = await twoContainersSynced();
    const k1 = ids[0];
    await on(A, () => A.store.deleteContainer(k1.c));
    await sync(A);
    await sync(B);
    setOnline(A, false);
    await on(A, () => A.store.restoreItem({ type: 'container', id: k1.c, title: '', sub: '', at: Date.now() }));
    await on(B, () => B.store.purgeItem({ type: 'container', id: k1.c, title: '', sub: '', at: Date.now() }));
    await sync(B);
    setOnline(A, true);
    await sync(A);
    await sync(B);

    const s = readServer();
    expect(orphans(s)).toEqual([]);
    const c = s.containers.find((x) => x.id === k1.c);
    expect(c?.deletedAt).toBeNull();
    expect(s.orders.filter((o) => o.containerId === k1.c)).toHaveLength(1);
    expect(s.tasks.filter((t) => t.orderId === k1.o)).toHaveLength(19);
    expect(s.comments.filter((x) => x.targetId === k1.o)).toHaveLength(1);
    expect(A.store.getState()).toEqual(s);
    expect(B.store.getState()).toEqual(s);
  });

  it('возврат задачи в работу без связи, пока другое устройство сохраняло своё: напоминание снова включено и после слияния', async () => {
    const { A, B, t1, t2 } = await twoDevicesSynced();
    await on(A, () => A.store.markNotified('task:' + t1));
    await sync(A);
    await sync(B);
    expect(readServer().notified['task:' + t1]).toBeTruthy();
    setOnline(A, false);
    await on(A, () => { A.store.toggleTask(t1); A.store.toggleTask(t1); }); // «Сделано», потом «Вернуть в работу»
    await on(B, () => B.store.renameTask(t2, 'Правка с B'));
    await sync(B);
    setOnline(A, true);
    await sync(A);
    await sync(B);
    expect(readServer().notified['task:' + t1]).toBe('');
    expect(A.store.getState().notified['task:' + t1]).toBe('');
    expect(B.store.getState().notified['task:' + t1]).toBe('');
    expect(taskOf(A, t2).title).toBe('Правка с B');
    expect(taskOf(A, t1).history).toHaveLength(2);
    expect(askCalls).toHaveLength(0);
  });
});

describe('Окно о конфликте: «Понятно» / закрыть / «Открыть копии»', () => {
  async function conflict(answer: boolean | null) {
    askAnswer = answer;
    location.hash = '#/';
    const { A, B, t1 } = await twoDevicesSynced();
    await on(A, () => A.store.renameTask(t1, 'Версия A'));
    await on(B, () => B.store.renameTask(t1, 'Версия B'));
    await sync(A);
    await sync(B);
    await later();
    expect(askCalls).toHaveLength(1);
    return location.hash;
  }
  it('окно закрыли (Esc / мимо) — как «Понятно»: никуда не переходим', async () => {
    expect(await conflict(null)).toBe('#/');
  });
  it('«Понятно» — никуда не переходим', async () => {
    expect(await conflict(true)).toBe('#/');
  });
  it('«Открыть копии» — экран резервных копий', async () => {
    expect(await conflict(false)).toBe('#/backups');
  });
});

describe('Резервные копии: без интернета, один список, 200 копий', () => {
  const tick = (d: Dev, ms: number) => on(d, () => vi.advanceTimersByTimeAsync(ms));

  it('копии перед удалением, сделанные без интернета, уходят на сервер при появлении сети', async () => {
    const A = await openDevice('A');
    const k1 = await seed(A, 'Контейнер 1');
    await seed(A, 'Контейнер 2');
    vi.useFakeTimers();
    await on(A, () => A.sync.startSync());
    await tick(A, 0);
    expect(server.row?.version).toBe(1);

    setOnline(A, false);
    await on(A, () => {
      window.dispatchEvent(new Event('offline'));
      A.store.deleteContainer(k1.c);
      A.store.purgeItem({ type: 'container', id: k1.c, title: '', sub: '', at: Date.now() });
    });
    await tick(A, 2_000);
    expect(server.backups).toHaveLength(0);
    const queued = await on(A, () => A.sync.queuedBackups().map((b) => b.reason));
    expect(queued).toEqual(['Перед удалением контейнера', 'Перед окончательным удалением']);

    setOnline(A, true);
    await on(A, () => { window.dispatchEvent(new Event('online')); });
    await tick(A, 100);
    expect(server.backups.map((b) => b.reason)).toEqual(['Перед удалением контейнера', 'Перед окончательным удалением']);
    expect(await on(A, () => A.sync.queuedBackups())).toHaveLength(0);
    const copy = JSON.parse(server.backups[1].data) as State;
    expect(copy.containers.some((c) => c.id === k1.c)).toBe(true); // копия до удаления
    expect(readServer().containers).toHaveLength(1);
  });

  it('если событие «online» не пришло — копии уходят после следующей удачной синхронизации', async () => {
    const A = await openDevice('A');
    const k1 = await seed(A, 'Контейнер 1');
    const k2 = await seed(A, 'Контейнер 2');
    vi.useFakeTimers();
    await on(A, () => A.sync.startSync());
    await tick(A, 0);
    setOnline(A, false);
    await on(A, () => A.store.deleteContainer(k1.c));
    await tick(A, 2_000);
    expect(server.backups).toHaveLength(0);
    setOnline(A, true); // сеть вернулась без события
    await on(A, () => A.store.renameTask(k2.t1, 'Правка'));
    await tick(A, 2_000);
    expect(serverTask(k2.t1).title).toBe('Правка');
    expect(server.backups.map((b) => b.reason)).toEqual(['Перед удалением контейнера']);
    expect(await on(A, () => A.sync.queuedBackups())).toHaveLength(0);
  });

  it('один список: копии сервера и только этого устройства, новые сверху; копия устройства скрыта, если такая же есть на сервере (±3 мин)', async () => {
    const A = await openDevice('A');
    const { combineBackups } = A.sync;
    const S = (n: number) => ({ ...A.store.getState(), lastBackup: 'копия ' + n }) as State;
    const t0 = Date.parse('2026-11-30T10:00:00Z');
    const iso = (t: number) => new Date(t).toISOString();
    const serverList = [
      { id: 2, reason: 'Перед окончательным удалением', created_at: iso(t0 + 60_000) },
      { id: 1, reason: 'Ежедневная копия', created_at: iso(t0 - 3_600_000) },
    ];
    const device = [
      { at: t0, reason: 'Перед окончательным удалением', data: S(1) }, // есть на сервере (через минуту) — скрыта
      { at: t0 + 600_000, reason: 'Перед окончательным удалением', data: S(2) }, // на 9 минут позже — своя
      { at: t0 + 30_000, reason: 'Перед удалением контейнера', data: S(3) }, // другого повода на сервере нет
      { at: t0 + 30_400, reason: 'Перед удалением контейнера', data: S(3) }, // она же из очереди на отправку
    ];
    const rows = combineBackups(serverList, device);
    expect(rows.map((r) => [r.reason, r.at])).toEqual([
      ['Перед окончательным удалением', t0 + 600_000],
      ['Перед окончательным удалением', t0 + 60_000],
      ['Перед удалением контейнера', t0 + 30_400],
      ['Ежедневная копия', t0 - 3_600_000],
    ]);
    expect((rows[0].load() as State).lastBackup).toBe('копия 2');

    // Одна копия сервера закрывает не больше одной копии устройства.
    const two = combineBackups([{ id: 5, reason: 'Перед восстановлением', created_at: iso(t0 + 60_000) }], [
      { at: t0, reason: 'Перед восстановлением', data: S(4) },
      { at: t0 + 50_000, reason: 'Перед восстановлением', data: S(5) },
    ]);
    expect(two.map((r) => r.at)).toEqual([t0 + 60_000, t0]);

    // Без интернета — только копии устройства.
    expect(combineBackups(null, device).map((r) => r.at)).toEqual([t0 + 600_000, t0 + 30_400, t0]);
  });

  it('список копий с сервера — до 200 последних', async () => {
    const A = await openDevice('A');
    for (let i = 1; i <= 250; i++) server.backups.push({ id: i, reason: 'Ежедневная копия', data: '{}', created_at: new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString() });
    const list = await on(A, () => A.sync.listServerBackups());
    expect(list).toHaveLength(200);
    expect(list[0].id).toBe(250);
  });
});

describe('Когда запускается синхронизация', () => {
  const tick = (d: Dev, ms: number) => on(d, () => vi.advanceTimersByTimeAsync(ms));
  async function startAuto(d: Dev) {
    vi.useFakeTimers();
    await on(d, () => d.sync.startSync());
    await tick(d, 0);
  }
  function setHidden(v: boolean | null) {
    if (v === null) delete (document as unknown as { hidden?: boolean }).hidden;
    else Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
  }
  afterEach(() => setHidden(null));

  it('приложение свернули (страница скрыта) — правка уходит сразу, без задержки', async () => {
    const A = await openDevice('A');
    const { t1 } = await seed(A);
    await startAuto(A);
    await on(A, () => A.store.setTaskDue(t1, '2026-12-05'));
    setHidden(true);
    await on(A, () => { document.dispatchEvent(new Event('visibilitychange')); });
    await tick(A, 5); // меньше обычной задержки
    expect(serverTask(t1).due).toBe('2026-12-05');
  });

  it('страницу закрывают (pagehide) — правка уходит сразу', async () => {
    const A = await openDevice('A');
    const { t1 } = await seed(A);
    await startAuto(A);
    await on(A, () => A.store.renameTask(t1, 'Перед закрытием'));
    await on(A, () => { window.dispatchEvent(new Event('pagehide')); });
    await tick(A, 5);
    expect(serverTask(t1).title).toBe('Перед закрытием');
  });

  it('вернулись в окно (focus) или на страницу (pageshow) — правки с другого устройства появляются сразу', async () => {
    const A = await openDevice('A');
    const { t1, t2 } = await seed(A);
    await startAuto(A);
    otherDevice((s) => { s.tasks.find((t) => t.id === t1)!.due = '2026-12-07'; });
    await on(A, () => { window.dispatchEvent(new Event('focus')); });
    await tick(A, 10);
    expect(taskOf(A, t1).due).toBe('2026-12-07');
    otherDevice((s) => { s.tasks.find((t) => t.id === t2)!.title = 'С телефона'; });
    await on(A, () => { window.dispatchEvent(new Event('pageshow')); });
    await tick(A, 10);
    expect(taskOf(A, t2).title).toBe('С телефона');
  });
});

describe('Обновление приложения: база синхронизации в прежнем формате', () => {
  /** Данные как у владельца: 4 контейнера, 4 заказа, 76 задач, комментарии. */
  async function ownerData() {
    const T = await openDevice('T');
    for (let i = 1; i <= 4; i++) await seed(T, 'Контейнер ' + i);
    T.client.alive = false;
    return clone(T.store.getState());
  }
  /** Устройство после обновления: данные и база {version, data} в хранилище, как их оставила прежняя версия. */
  async function deviceWith(state: State, baseVersion: number, baseData: State) {
    const storage = new MemStorage();
    storage.setItem(STATE_KEY, JSON.stringify(state));
    storage.setItem(BASE_KEY, JSON.stringify({ version: baseVersion, data: jsonb(baseData) }));
    return openDevice('A', storage);
  }
  const setServer = (data: State, version: number) => { server.row = { data: JSON.stringify(data), version, updated_at: null }; };

  it('сервер v64, правок нет: ничего не отправляется, ложных конфликтов нет', async () => {
    const S = await ownerData();
    setServer(S, 64);
    const A = await deviceWith(S, 64, S);
    expect(A.sync.hasUnsynced()).toBe(false);
    await sync(A);
    expect(writesBy('A')).toHaveLength(0);
    expect(server.row!.version).toBe(64);
    expect(stable(A.store.getState())).toBe(stable(S));
    expect(askCalls).toHaveLength(0);
  });

  it('сервер v64, правка на устройстве: уходит как v65, с сервера ничего не пропадает', async () => {
    const S = await ownerData();
    setServer(S, 64);
    const local = clone(S);
    local.tasks[0].title = 'Правка на устройстве';
    local.comments.push({ id: 'local-c', targetType: 'task', targetId: local.tasks[5].id, text: 'новый', createdAt: 1, editedAt: null });
    const A = await deviceWith(local, 64, S);
    await sync(A);
    const s = readServer();
    expect(server.row!.version).toBe(65);
    expect(s.containers).toHaveLength(4);
    expect(s.orders).toHaveLength(4);
    expect(s.tasks).toHaveLength(S.tasks.length);
    expect(s.tasks[0].title).toBe('Правка на устройстве');
    expect(s.comments.map((c) => c.id).sort()).toEqual([...S.comments.map((c) => c.id), 'local-c'].sort());
    expect(askCalls).toHaveLength(0);
  });

  it('сервер v65 с правкой другого устройства + правка на устройстве: после синхронизации есть обе, ничего не потеряно', async () => {
    const S = await ownerData();
    const remote = clone(S);
    remote.tasks[1].due = '2026-12-15';
    remote.comments.push({ id: 'remote-c', targetType: 'order', targetId: remote.orders[2].id, text: 'с компьютера', createdAt: 2, editedAt: null });
    setServer(remote, 65);
    const local = clone(S);
    local.tasks[0].title = 'Правка на устройстве';
    local.containers[3].transport.eta = '2026-12-20';
    const A = await deviceWith(local, 64, S);
    await sync(A);
    const s = readServer();
    expect(server.row!.version).toBe(66);
    expect(s.tasks).toHaveLength(S.tasks.length);
    expect(s.tasks[0].title).toBe('Правка на устройстве');
    expect(s.tasks[1].due).toBe('2026-12-15');
    expect(s.containers[3].transport.eta).toBe('2026-12-20');
    expect(s.comments.map((c) => c.id)).toContain('remote-c');
    expect(s.comments).toHaveLength(S.comments.length + 1);
    expect(orphans(s)).toEqual([]);
    expect(A.store.getState()).toEqual(s);
    expect(askCalls).toHaveLength(0);
    expect((await allLocalBackups(A)).filter((b) => b.reason === 'Версия с другого устройства')).toHaveLength(0);
  });

  it('сервер v64, данные устройства потеряны, база осталась: сервер не трогается, данные возвращаются', async () => {
    const S = await ownerData();
    setServer(S, 64);
    const storage = new MemStorage();
    storage.setItem(BASE_KEY, JSON.stringify({ version: 64, data: S }));
    const A = await openDevice('A', storage);
    expect(A.store.getState().containers).toHaveLength(0);
    await sync(A);
    expect(writesBy('A')).toHaveLength(0);
    expect(server.row!.version).toBe(64);
    expect(stable(A.store.getState())).toBe(stable(S));
  });
});
