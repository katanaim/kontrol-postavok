// Обновление приложения у владельца: база синхронизации лежала в localStorage в прежнем формате
// { version, data }. persist.ts при запуске переносит её в IndexedDB. Первая синхронизация после
// обновления должна работать с перенесённой базой как раньше: без ложных конфликтов, без повторной
// отправки старых данных и без потерь с любой стороны.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi } from 'vitest';
import type { State } from '../src/store';

const fake = vi.hoisted(() => {
  const server = { row: null as null | { data: string; version: number }, writes: 0, backups: [] as unknown[] };
  const askCalls: unknown[] = [];
  const appState = {
    select: (_cols: string) => ({
      maybeSingle: async () => ({ data: server.row ? { version: server.row.version } : null, error: null }),
      single: async () => (server.row
        ? { data: { data: JSON.parse(server.row.data), version: server.row.version }, error: null }
        : { data: null, error: { message: 'no rows', code: 'PGRST116' } }),
    }),
    insert: async (row: { data: unknown; version: number }) => {
      if (server.row) return { data: null, error: { message: 'duplicate key', code: '23505' } };
      server.writes++;
      server.row = { data: JSON.stringify(row.data), version: row.version };
      return { data: null, error: null };
    },
    update: (patch: { data: unknown; version: number }) => ({
      eq: (_col: string, v: number) => ({
        select: async (_c: string) => {
          if (!server.row || server.row.version !== v) return { data: [], error: null };
          server.writes++;
          server.row = { data: JSON.stringify(patch.data), version: patch.version };
          return { data: [{ version: patch.version }], error: null };
        },
      }),
    }),
  };
  const appBackups = { insert: async (row: unknown) => { server.backups.push(row); return { data: null, error: null }; } };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null }),
      signOut: async () => ({ error: null }),
    },
    from: (table: string) => (table === 'app_state' ? appState : appBackups),
  };
  return { server, client, askCalls };
});

vi.mock('../src/cloud', () => ({ supabase: fake.client, AUTH_KEY: 'test:auth', hasStoredSession: () => true }));
vi.mock('../src/ui/kit', () => ({ ask: vi.fn(async (o: unknown) => { fake.askCalls.push(o); return true; }) }));

const STATE_KEY = 'kontrol-postavok:v1';
const BASE_KEY = 'kontrol-postavok:sync-base';
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const orderInput = (name: string) => ({
  name, novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: null, discount: false, advance: null, deposit: null,
});

/** Данные как у владельца: 4 контейнера, 4 заказа, задачи по шаблону, комментарии. */
async function ownerData(): Promise<State> {
  vi.resetModules();
  const st = await import('../src/store');
  st.wipeLocal();
  for (let i = 1; i <= 4; i++) {
    const c = st.addContainer('MSKU-' + i, 'Контейнер ' + i);
    st.addOrder(c, orderInput('Заказ ' + i), i === 1 ? 'Комментарий' : '');
  }
  const s = clone(st.getState());
  st.wipeLocal();
  localStorage.clear();
  return s;
}

/** Запуск обновлённого приложения: старые ключи в localStorage → перенос в IndexedDB → модули. */
async function bootUpdated(local: State | null, base: { version: number; data: State }) {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); // чистая IndexedDB
  localStorage.clear();
  if (local) localStorage.setItem(STATE_KEY, JSON.stringify(local));
  localStorage.setItem(BASE_KEY, JSON.stringify(base));
  vi.resetModules();
  const persist = await import('../src/persist');
  await persist.initPersist();
  expect(persist.persistMode()).toBe('indexeddb');
  expect(localStorage.getItem(BASE_KEY)).toBeNull(); // база перенесена
  const store = await import('../src/store');
  const sync = await import('../src/sync');
  return { persist, store, sync };
}

function reset() {
  fake.server.row = null;
  fake.server.writes = 0;
  fake.server.backups.length = 0;
  fake.askCalls.length = 0;
}
const serverState = () => JSON.parse(fake.server.row!.data) as State;

describe('Обновление: перенесённая база синхронизации (IndexedDB)', () => {
  it('сервер v64, правок нет: ничего не отправляется, конфликтов нет', async () => {
    reset();
    const S = await ownerData();
    fake.server.row = { data: JSON.stringify(S), version: 64 };
    const { store, sync } = await bootUpdated(S, { version: 64, data: S });
    expect(sync.hasUnsynced()).toBe(false);
    await sync.syncNow();
    expect(fake.server.writes).toBe(0);
    expect(fake.server.row!.version).toBe(64);
    expect(store.getState()).toEqual(S);
    expect(fake.askCalls).toHaveLength(0);
  });

  it('сервер v64, правка на устройстве: уходит как v65, база обновляется уже в IndexedDB', async () => {
    reset();
    const S = await ownerData();
    fake.server.row = { data: JSON.stringify(S), version: 64 };
    const local = clone(S);
    local.tasks[0].title = 'Правка на устройстве';
    const { persist, store, sync } = await bootUpdated(local, { version: 64, data: S });
    await sync.syncNow();
    expect(fake.server.row!.version).toBe(65);
    const s = serverState();
    expect(s.tasks).toHaveLength(S.tasks.length);
    expect(s.containers).toHaveLength(4);
    expect(s.comments).toHaveLength(S.comments.length);
    expect(s.tasks[0].title).toBe('Правка на устройстве');
    expect(store.getState()).toEqual(local);
    expect(persist.readKey<{ version: number }>(persist.KEYS.syncBase)?.version).toBe(65);
    expect(localStorage.getItem(BASE_KEY)).toBeNull();
    expect(fake.askCalls).toHaveLength(0);
  });

  it('сервер v65 с правкой другого устройства + правка на устройстве: обе на месте, ничего не потеряно', async () => {
    reset();
    const S = await ownerData();
    const remote = clone(S);
    remote.tasks[1].due = '2026-12-15';
    remote.comments.push({ id: 'remote-c', targetType: 'order', targetId: remote.orders[2].id, text: 'с компьютера', createdAt: 2, editedAt: null });
    fake.server.row = { data: JSON.stringify(remote), version: 65 };
    const local = clone(S);
    local.tasks[0].title = 'Правка на устройстве';
    local.containers[3].transport.eta = '2026-12-20';
    const { store, sync } = await bootUpdated(local, { version: 64, data: S });
    await sync.syncNow();
    expect(fake.server.row!.version).toBe(66);
    const s = serverState();
    expect(s.tasks).toHaveLength(S.tasks.length);
    expect(s.tasks[0].title).toBe('Правка на устройстве');
    expect(s.tasks[1].due).toBe('2026-12-15');
    expect(s.containers[3].transport.eta).toBe('2026-12-20');
    expect(s.comments.map((c) => c.id)).toEqual([...S.comments.map((c) => c.id), 'remote-c']);
    expect(store.getState()).toEqual(s);
    expect(fake.askCalls).toHaveLength(0);
    expect(fake.server.backups).toHaveLength(0);
  });
});
