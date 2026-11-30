// Хранилище на устройстве с синхронным API.
// Основной режим — IndexedDB: при старте все ключи загружаются в память (initPersist),
// чтение идёт из памяти, запись — сразу в память и по очереди в IndexedDB.
// В IndexedDB места на порядки больше, чем в localStorage (≈2,5 млн символов в Safari),
// и браузер реже очищает её. Если IndexedDB недоступна (тесты, старые браузеры, приватный
// режим с ошибкой), всё работает через localStorage, как раньше.

export const KEYS = {
  state: 'kontrol-postavok:v1',
  backups: 'kontrol-postavok:backups',
  syncBase: 'kontrol-postavok:sync-base',
  backupQueue: 'kontrol-postavok:backup-queue',
} as const;

const DB_NAME = 'kontrol-postavok';
const STORE = 'kv';
const LEGACY_KEYS: string[] = [KEYS.state, KEYS.backups, KEYS.syncBase, KEYS.backupQueue];

let db: IDBDatabase | null = null;
let useIdb = false;
let ready = false;
const mem = new Map<string, unknown>();
let chain: Promise<unknown> = Promise.resolve();

const external = new Map<string, Set<() => void>>();
const errorListeners = new Set<(e: unknown) => void>();
const channel: BroadcastChannel | null =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('kontrol-postavok-persist') : null;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

async function idbGetAll(): Promise<Array<[string, unknown]>> {
  const tx = db!.transaction(STORE, 'readonly');
  const store = tx.objectStore(STORE);
  const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
  return keys.map((k, i) => [String(k), values[i]]);
}

async function idbGet(key: string): Promise<unknown> {
  return req(db!.transaction(STORE, 'readonly').objectStore(STORE).get(key));
}

function idbWrite(key: string, value: unknown, del = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db!.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    if (del) store.delete(key); else store.put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
  });
}

function notifyExternal(key: string) { external.get(key)?.forEach((cb) => cb()); }

/** Загрузить данные с устройства в память. Вызывается один раз до запуска интерфейса. */
export async function initPersist(): Promise<void> {
  if (ready) return;
  ready = true;
  if (typeof indexedDB === 'undefined') return;
  try {
    db = await openDb();
    for (const [k, v] of await idbGetAll()) mem.set(k, v);
    // Перенос со старой версии, которая хранила всё в localStorage.
    for (const k of LEGACY_KEYS) {
      let raw: string | null = null;
      try { raw = localStorage.getItem(k); } catch { /* недоступно */ }
      if (raw == null) continue;
      if (!mem.has(k)) {
        try { const v = JSON.parse(raw); mem.set(k, v); await idbWrite(k, v); } catch { continue; }
      }
      try { localStorage.removeItem(k); } catch { /* ignore */ }
    }
    useIdb = true;
    // Просим браузер не удалять данные сайта при нехватке места.
    try { void navigator.storage?.persist?.(); } catch { /* ignore */ }
  } catch {
    useIdb = false;
    db = null;
  }
  channel?.addEventListener('message', async (e: MessageEvent) => {
    const key = (e.data as { key?: string })?.key;
    if (!useIdb || !key) return;
    try { const v = await idbGet(key); if (v === undefined) mem.delete(key); else mem.set(key, v); } catch { return; }
    notifyExternal(key);
  });
}

/** Режим хранения (для диагностики и тестов). */
export const persistMode = (): 'indexeddb' | 'localstorage' => (useIdb ? 'indexeddb' : 'localstorage');

export function readKey<T>(key: string): T | null {
  if (useIdb) return mem.has(key) ? (mem.get(key) as T) : null;
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}

/**
 * Записать значение. В режиме IndexedDB никогда не бросает исключений (ошибки приходят в onPersistError),
 * в режиме localStorage бросает при нехватке места — вызывающий код решает, что делать.
 */
export function writeKey(key: string, value: unknown): void {
  if (useIdb) {
    mem.set(key, value);
    chain = chain
      .then(() => idbWrite(key, value))
      .then(() => channel?.postMessage({ key }))
      .catch((e) => errorListeners.forEach((l) => l(e)));
    return;
  }
  localStorage.setItem(key, JSON.stringify(value));
}

export function removeKey(key: string): void {
  if (useIdb) {
    mem.delete(key);
    chain = chain
      .then(() => idbWrite(key, null, true))
      .then(() => channel?.postMessage({ key }))
      .catch((e) => errorListeners.forEach((l) => l(e)));
    return;
  }
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

/** Дождаться, пока все записи дойдут до диска (перед выходом, при скрытии страницы). */
export function flushPersist(): Promise<void> { return chain.then(() => undefined, () => undefined); }

/** Ключ изменили в другой вкладке этого браузера. */
export function onExternalChange(key: string, cb: () => void): () => void {
  if (!external.has(key)) external.set(key, new Set());
  external.get(key)!.add(cb);
  return () => { external.get(key)?.delete(cb); };
}

export function onPersistError(cb: (e: unknown) => void): () => void {
  errorListeners.add(cb);
  return () => { errorListeners.delete(cb); };
}

// В режиме localStorage изменения из других вкладок приходят событием storage.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (!useIdb && e.key) notifyExternal(e.key); });
}
