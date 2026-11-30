// Синхронизация: данные сначала сохраняются на устройстве, затем уходят на сервер.
// На сервере одна строка app_state с номером версии. Если другое устройство успело
// сохранить раньше — скачиваем его версию, сливаем (src/merge.ts) и отправляем снова.
//
// Правила безопасности:
// - после каждого ожидания ответа сервера состояние перечитывается: правки, сделанные во время
//   запроса, никогда не затираются (сливаются трёхсторонне);
// - результаты синхронизации, начатой до выхода (или до сброса базы в другой вкладке), отбрасываются;
// - устройство без контейнеров/заказов/задач никогда не отправляет пустые данные поверх
//   непустых — оно считается новым и скачивает данные;
// - перед отправкой, в которой пропадает больше половины объектов, на сервере делается копия.
import { useSyncExternalStore } from 'react';
import { supabase } from './cloud';
import { getState, applyRemote, onLocalChange, setBackupHook, backup, wipeLocal, type State } from './store';
import { mergeStates, stable } from './merge';
import { KEYS, readKey, writeKey, removeKey, flushPersist, onExternalChange } from './persist';
import { ask } from './ui/kit';
import { go } from './router';

type Base = { version: number; data: State };

export type SyncStatus = { kind: 'idle' | 'syncing' | 'synced' | 'offline' | 'error'; at?: number; message?: string };
let status: SyncStatus = { kind: 'idle' };
const statusListeners = new Set<() => void>();
function setStatus(s: SyncStatus) { status = s; statusListeners.forEach((l) => l()); }
export const useSyncStatus = () =>
  useSyncExternalStore((l) => { statusListeners.add(l); return () => { statusListeners.delete(l); }; }, () => status);

// ---------- База: последняя версия, которая есть и здесь, и на сервере ----------

/** Формат прежних версий тот же: { version, data }. */
function loadBase(): Base | null {
  try {
    const b = readKey<{ version: unknown; data: unknown }>(KEYS.syncBase);
    if (!b || typeof b !== 'object') return null;
    const version = typeof b.version === 'string' && /^\d+$/.test(b.version) ? Number(b.version) : b.version;
    const data = b.data as State | null;
    if (typeof version !== 'number' || !Number.isFinite(version) || !data || typeof data !== 'object' || !Array.isArray(data.containers)) return null;
    return { version, data };
  } catch { return null; }
}
let base: Base | null = loadBase();
let baseStr = base ? stable(base.data) : '';
/** Растёт при выходе и сбросе базы: результаты синхронизаций, начатых раньше, отбрасываются. */
let gen = 0;

function saveBase(b: Base) {
  base = b; baseStr = stable(b.data);
  try { writeKey(KEYS.syncBase, b); } catch { /* нет места: слияние будет менее точным, но данные не теряются */ }
}
export function forgetBase() {
  gen++;
  base = null; baseStr = '';
  try { removeKey(KEYS.syncBase); } catch { /* ignore */ }
}

// Выход в другой вкладке этого браузера стёр базу — здесь она тоже больше не годится.
onExternalChange(KEYS.syncBase, () => {
  if (loadBase() || !base) return;
  gen++;
  base = null; baseStr = '';
});

/** Есть изменения, которых ещё нет на сервере. */
export const hasUnsynced = () => !base || stable(getState()) !== baseStr;

const isNetwork = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return !navigator.onLine || /fetch|network|load failed|timeout/i.test(m);
};

/** Есть ли что терять: контейнеры, заказы или задачи. */
const hasData = (s: State | null | undefined) =>
  !!s && ((s.containers?.length ?? 0) + (s.orders?.length ?? 0) + (s.tasks?.length ?? 0)) > 0;

const objectIds = (s: State) => new Set([...(s.containers ?? []), ...(s.orders ?? []), ...(s.tasks ?? [])].map((x) => x.id));

/** В отправке пропадает больше половины объектов (и не меньше 5) — сначала копия того, что на сервере. */
async function copyBeforeBigDrop(prev: State, next: State) {
  const before = objectIds(prev);
  const after = objectIds(next);
  let lost = 0;
  for (const id of before) if (!after.has(id)) lost++;
  if (lost < 5 || lost * 2 <= before.size) return;
  const { error } = await supabase.from('app_backups').insert({ reason: 'Перед большим удалением', data: prev });
  if (error) throw error; // без копии не отправляем
}

// ---------- Синхронизация ----------

let inflight: Promise<void> | null = null;
let inflightGen = 0;
let again = false;
let paused = false; // после выхода автоматические запуски не работают до следующего startSync()

export function syncNow(): Promise<void> {
  if (inflight) {
    // Идёт синхронизация: она повторится сама. Если же она начата до выхода — её результат
    // будет отброшен, поэтому новую запускаем после неё.
    if (inflightGen === gen) { again = true; return Promise.resolve(); }
    return inflight.then(() => syncNow());
  }
  const g = gen;
  inflightGen = g;
  const run = (async () => {
    try {
      let guard = 0;
      do { again = false; await syncOnce(g); } while (again && g === gen && ++guard < 5);
      if (g === gen) void flushBackupQueue();
    } catch (e) {
      if (g === gen) setStatus(isNetwork(e) ? { kind: 'offline' } : { kind: 'error', message: String((e as Error)?.message ?? e) });
    } finally {
      inflight = null;
    }
  })();
  inflight = run;
  return run;
}

/** Дождаться окончания идущей синхронизации (не дольше ms). */
export async function waitForSync(ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (inflight && Date.now() < deadline) {
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([inflight, new Promise<void>((r) => { t = setTimeout(r, Math.max(0, deadline - Date.now())); })]);
    clearTimeout(t);
  }
}

async function syncOnce(g: number) {
  const stale = () => g !== gen;
  if (!navigator.onLine) { setStatus({ kind: 'offline' }); return; }
  const { data: sess } = await supabase.auth.getSession();
  if (stale() || !sess.session) return; // экран входа покажет AuthGate
  setStatus({ kind: 'syncing' });

  const head = await supabase.from('app_state').select('version').maybeSingle();
  if (stale()) return;
  if (head.error) throw head.error;
  const local = getState();
  const localStr = stable(local);
  const dirty = !base || localStr !== baseStr;

  // На сервере ещё ничего нет — загружаем данные этого устройства (пустые не загружаем).
  if (!head.data) {
    if (!hasData(local)) { setStatus({ kind: 'synced', at: Date.now() }); return; }
    const ins = await supabase.from('app_state').insert({ data: local, version: 1 });
    if (stale()) return;
    if (ins.error) { if (ins.error.code === '23505') { again = true; return; } throw ins.error; }
    saveBase({ version: 1, data: local });
    setStatus({ kind: 'synced', at: Date.now() });
    return;
  }

  const serverVersion = Number(head.data.version);
  // Пустое устройство при непустой базе — это не «пользователь всё удалил», а новое/очищенное
  // устройство: не отправляем, а скачиваем.
  const emptyOverData = dirty && !hasData(local) && hasData(base?.data);

  // Сервер не менялся с прошлой синхронизации — просто отправляем своё.
  if (base && serverVersion === base.version && !emptyOverData) {
    if (!dirty) { setStatus({ kind: 'synced', at: Date.now() }); return; }
    const prev = base;
    await copyBeforeBigDrop(prev.data, local);
    if (stale()) return;
    const next = prev.version + 1;
    const upd = await supabase.from('app_state')
      .update({ data: local, version: next, updated_at: new Date().toISOString() })
      .eq('version', prev.version)
      .select('version');
    if (stale()) return;
    if (upd.error) throw upd.error;
    // На сервере теперь ровно то, что отправили. Правки, сделанные во время запроса, уйдут следующей синхронизацией.
    if (upd.data && upd.data.length === 1) { saveBase({ version: next, data: local }); setStatus({ kind: 'synced', at: Date.now() }); }
    else again = true; // другое устройство успело раньше
    return;
  }

  // На сервере новая версия (или у устройства нет базы) — скачиваем.
  const full = await supabase.from('app_state').select('data, version').single();
  if (stale()) return;
  if (full.error) throw full.error;
  const remote = { ...(full.data.data as State) };
  const remoteVersion = Number(full.data.version);

  // Пока шло скачивание, здесь могли что-то изменить — берём состояние на этот момент.
  // Дальше до applyRemote ожиданий нет, поэтому ничего не может проскочить.
  const cur = getState();
  const curDirty = !base || stable(cur) !== baseStr;

  if (!curDirty || !hasData(cur)) {
    applyRemote(remote);
    saveBase({ version: remoteVersion, data: remote });
    setStatus({ kind: 'synced', at: Date.now() });
    return;
  }

  // Изменения есть и здесь, и там: сливаем.
  const { merged, conflicts } = mergeStates(base?.data ?? null, cur, remote);
  saveBase({ version: remoteVersion, data: remote });
  applyRemote(merged);
  again = true; // отправить результат слияния
  if (conflicts > 0) {
    backup('Версия с другого устройства', remote);
    void ask({
      title: 'Данные меняли на двух устройствах',
      text: 'Оставлены правки с этого устройства. Вторая версия — в «Настройки → Резервные копии».',
      ok: 'Понятно', cancel: 'Открыть копии',
    }).then((r) => { if (r === false) go('/backups'); });
  }
}

// ---------- Выход ----------

/**
 * Выход на этом устройстве: дождаться идущей синхронизации, отбросить результаты всех
 * начатых раньше, выйти из аккаунта и очистить устройство.
 */
export async function logout(): Promise<void> {
  paused = true; // новых автоматических запусков больше нет
  window.clearTimeout(timer);
  if (!inflight && hasUnsynced()) void syncNow(); // последняя попытка отправить неотправленное
  await waitForSync();
  // Копии, сделанные без интернета, — последняя попытка отправить (недолго: выход важнее).
  await Promise.race([flushBackupQueue().catch(() => undefined), new Promise<void>((r) => setTimeout(r, 5_000))]);
  gen++;
  try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* сессия всё равно забудется ниже */ }
  forgetBase();
  try { removeKey(KEYS.backupQueue); } catch { /* ignore */ }
  wipeLocal();
  await flushPersist();
  setStatus({ kind: 'idle' });
}

// ---------- Резервные копии на сервере ----------

export type ServerBackup = { id: number; reason: string; created_at: string };
type Queued = { reason: string; at: number; data: State; tries?: number };
const QUEUE_MAX = 10;

function readQueue(): Queued[] {
  try { const q = readKey<Queued[]>(KEYS.backupQueue); return Array.isArray(q) ? q : []; } catch { return []; }
}
function writeQueue(q: Queued[]) {
  if (q.length === 0) { try { removeKey(KEYS.backupQueue); } catch { /* ignore */ } return; }
  for (const n of [QUEUE_MAX, 5, 2, 1]) {
    try { writeKey(KEYS.backupQueue, q.slice(-n)); return; } catch { /* нет места — храним меньше */ }
  }
}
const sameCopy = (a: Queued, b: Queued) => a.at === b.at && a.reason === b.reason;

/** Копии, которые ещё не попали на сервер (сделаны без интернета). */
export const queuedBackups = (): { at: number; reason: string; data: State }[] => readQueue();

async function serverBackup(reason: string, data: State) {
  const item: Queued = { reason, at: Date.now(), data };
  try {
    if (!navigator.onLine) throw new Error('offline');
    const { data: sess } = await supabase.auth.getSession();
    if (!sess.session) throw new Error('no session');
    const { error } = await supabase.from('app_backups').insert({ reason, data });
    if (error) throw error;
  } catch {
    // Отправим, когда появится интернет (событие online или следующая удачная синхронизация).
    writeQueue([...readQueue(), item]);
  }
}

let flushing: Promise<void> | null = null;
/** Отправить на сервер копии, сделанные без интернета. */
export function flushBackupQueue(): Promise<void> {
  if (flushing) return flushing;
  if (readQueue().length === 0 || !navigator.onLine) return Promise.resolve();
  const g = gen;
  flushing = (async () => {
    try {
      const { data: sess } = await supabase.auth.getSession();
      if (!sess.session || g !== gen) return;
      for (let q = readQueue(); q.length > 0; q = readQueue()) {
        const item = q[0];
        const { error } = await supabase.from('app_backups')
          .insert({ reason: item.reason, data: item.data, created_at: new Date(item.at).toISOString() });
        if (g !== gen) return;
        if (error) {
          if (isNetwork(error)) return;
          // Сервер отказывает не из-за сети: несколько попыток, потом копия остаётся только на устройстве.
          const tries = (item.tries ?? 0) + 1;
          if (tries < 5) { writeQueue(readQueue().map((x) => (sameCopy(x, item) ? { ...x, tries } : x))); return; }
        }
        writeQueue(readQueue().filter((x) => !sameCopy(x, item)));
      }
    } catch { /* попробуем в следующий раз */ } finally {
      flushing = null;
    }
  })();
  return flushing;
}

export async function listServerBackups(): Promise<ServerBackup[]> {
  const { data, error } = await supabase.from('app_backups').select('id, reason, created_at').order('created_at', { ascending: false }).limit(200);
  if (error) throw error;
  return data as ServerBackup[];
}

export async function loadServerBackup(id: number): Promise<State> {
  const { data, error } = await supabase.from('app_backups').select('data').eq('id', id).single();
  if (error) throw error;
  return data.data as State;
}

export type BackupRow = { key: string; at: number; reason: string; load: () => Promise<State> | State };
type DeviceCopy = { at: number; reason: string; data: State };
const NEAR = 3 * 60_000;

/**
 * Один список копий: с сервера и только с этого устройства, новые сверху.
 * Копия устройства скрывается, если на сервере есть копия с той же причиной в пределах ±3 минут
 * (каждая серверная копия «закрывает» не больше одной копии устройства).
 */
export function combineBackups(server: ServerBackup[] | null, device: DeviceCopy[]): BackupRow[] {
  // Копии устройства из двух источников (последние копии и очередь на отправку) — без повторов.
  const dev: DeviceCopy[] = [];
  for (const d of [...device].sort((a, b) => b.at - a.at)) {
    if (!dev.some((x) => x.reason === d.reason && Math.abs(x.at - d.at) < 5_000)) dev.push(d);
  }
  const srv = (server ?? []).map((b) => ({ ...b, at: new Date(b.created_at).getTime(), used: false }));
  const rows: BackupRow[] = srv.map((b) => ({ key: 's' + b.id, at: b.at, reason: b.reason, load: () => loadServerBackup(b.id) }));
  for (const d of dev) {
    let best: (typeof srv)[number] | null = null;
    for (const s of srv) {
      if (s.used || s.reason !== d.reason || Math.abs(s.at - d.at) > NEAR) continue;
      if (!best || Math.abs(s.at - d.at) < Math.abs(best.at - d.at)) best = s;
    }
    if (best) { best.used = true; continue; }
    rows.push({ key: 'd' + d.at + d.reason, at: d.at, reason: d.reason, load: () => d.data });
  }
  return rows.sort((a, b) => b.at - a.at);
}

// ---------- Запуск ----------

let timer: number | undefined;
export function scheduleSync(delay = 800) {
  window.clearTimeout(timer);
  if (paused) return;
  timer = window.setTimeout(() => { if (!paused) void syncNow(); }, delay);
}
/** Сразу, без задержки: страницу вот-вот скроют или выгрузят. */
function syncImmediately() {
  window.clearTimeout(timer);
  if (!paused) void syncNow();
}

let started = false;
export function startSync() {
  paused = false;
  if (started) { void syncNow(); return; }
  started = true;
  onLocalChange(() => scheduleSync());
  setBackupHook((reason, data) => { if (reason !== 'Ежедневная копия') void serverBackup(reason, data); });
  window.addEventListener('online', () => { scheduleSync(0); if (!paused) void flushBackupQueue(); });
  window.addEventListener('offline', () => setStatus({ kind: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (document.hidden) syncImmediately(); else scheduleSync(0); });
  window.addEventListener('pagehide', () => syncImmediately());
  window.addEventListener('focus', () => scheduleSync(0));
  window.addEventListener('pageshow', () => scheduleSync(0));
  window.setInterval(() => { if (!document.hidden && !paused) void syncNow(); }, 20_000);
  void syncNow();
}
