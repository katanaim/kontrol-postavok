/**
 * Хранилище данных приложения поверх persist.ts (A6-15): состояние и копии на устройстве — в IndexedDB,
 * при её отсутствии — в localStorage; предупреждение о нехватке места — один раз; выход стирает данные;
 * изменения из другой вкладки подхватываются.
 *
 * Запуск: npx vitest run tests/store-persist.spec.ts
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { State } from '../src/store';

type Store = typeof import('../src/store');
type Persist = typeof import('../src/persist');

const FULL = 'Не удалось сохранить изменения: на устройстве закончилось место.';
const input = { name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null };

async function boot(): Promise<{ store: Store; persist: Persist }> {
  vi.resetModules();
  const persist = await import('../src/persist');
  await persist.initPersist();
  const store = await import('../src/store');
  return { store, persist };
}

function idbPut(key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('kontrol-postavok', 1);
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => { r.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

let alertSpy: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  alertSpy = vi.fn();
  vi.stubGlobal('alert', alertSpy);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Хранение в IndexedDB', () => {
  it('изменения пишутся в IndexedDB (не в localStorage) и читаются после перезапуска', async () => {
    let { store, persist } = await boot();
    expect(persist.persistMode()).toBe('indexeddb');
    const c = store.addContainer('MSCU 1', '123 контейнер');
    store.addOrder(c, input, 'заметка');
    await persist.flushPersist();
    expect(localStorage.length).toBe(0);

    ({ store, persist } = await boot());
    expect(store.getState().containers.map((x) => x.name)).toEqual(['123 контейнер']);
    expect(store.getState().tasks).toHaveLength(19);
    expect(store.getState().comments.map((x) => x.text)).toEqual(['заметка']);
  });

  it('копии на устройстве — последние 5, новые первыми', async () => {
    let { store, persist } = await boot();
    store.addContainer('1', 'A');
    for (let i = 1; i <= 7; i++) store.backup(`копия ${i}`);
    expect(store.listBackups().map((b) => b.reason)).toEqual(['копия 7', 'копия 6', 'копия 5', 'копия 4', 'копия 3']);
    expect(store.listBackups()[0].data.containers).toHaveLength(1);
    await persist.flushPersist();
    ({ store, persist } = await boot());
    expect(store.listBackups()).toHaveLength(5);
  });

  it('выход (wipeLocal) стирает данные и копии с устройства', async () => {
    let { store, persist } = await boot();
    store.addContainer('1', 'A');
    store.backup('копия');
    store.wipeLocal();
    expect(store.getState().containers).toEqual([]);
    await persist.flushPersist();
    ({ store, persist } = await boot());
    expect(store.getState().containers).toEqual([]);
    expect(store.listBackups()).toEqual([]);
    expect(persist.readKey(persist.KEYS.state)).toBeNull();
  });

  it('ошибка записи (место закончилось) — одно предупреждение, данные в памяти не теряются', async () => {
    const { store, persist } = await boot();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    store.addContainer('1', 'A');
    store.addContainer('2', 'B');
    await persist.flushPersist();
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(FULL);
    expect(store.getState().containers).toHaveLength(2);
  });

  it('изменения из другой вкладки подхватываются', async () => {
    const { store } = await boot();
    store.addContainer('1', 'A');
    const other: State = { ...JSON.parse(JSON.stringify(store.getState())) };
    other.containers[0].name = 'Из другой вкладки';
    await idbPut('kontrol-postavok:v1', other);
    const ch = new BroadcastChannel('kontrol-postavok-persist'); // «другая вкладка» сообщает о записи
    ch.postMessage({ key: 'kontrol-postavok:v1' });
    const start = Date.now();
    while (store.getState().containers[0].name !== 'Из другой вкладки' && Date.now() - start < 2000) await new Promise((r) => setTimeout(r, 10));
    ch.close();
    expect(store.getState().containers[0].name).toBe('Из другой вкладки');
  });
});

describe('Хранение в localStorage (нет IndexedDB)', () => {
  it('переполнение: предупреждение один раз на серию ошибок; данные в памяти остаются', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { store, persist } = await boot();
    expect(persist.persistMode()).toBe('localstorage');
    const real = localStorage.setItem.bind(localStorage);
    let full = true;
    vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      real(k, v);
    });
    store.addContainer('1', 'A');
    store.addContainer('2', 'B');
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(store.getState().containers).toHaveLength(2);

    full = false;
    store.addContainer('3', 'C'); // место освободилось — сохранилось всё
    expect((JSON.parse(localStorage.getItem('kontrol-postavok:v1')!) as State).containers).toHaveLength(3);
    full = true;
    store.addContainer('4', 'D');
    expect(alertSpy).toHaveBeenCalledTimes(2);
  });

  it('копии при нехватке места: храним меньше, но последнюю — всегда', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { store } = await boot();
    store.addContainer('1', 'A');
    for (let i = 1; i <= 5; i++) store.backup(`копия ${i}`);
    const real = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'kontrol-postavok:backups' && (JSON.parse(v) as unknown[]).length > 2) throw new DOMException('full', 'QuotaExceededError');
      real(k, v);
    });
    store.backup('новая');
    expect(store.listBackups().map((b) => b.reason)).toEqual(['новая', 'копия 5']);
  });
});
