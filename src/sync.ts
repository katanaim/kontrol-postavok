// Синхронизация: данные сначала сохраняются на устройстве, затем уходят на сервер.
// На сервере одна строка app_state с номером версии. Если другое устройство успело
// сохранить раньше — скачиваем его версию, сливаем по объектам и отправляем снова.
import { useSyncExternalStore } from 'react';
import { supabase } from './cloud';
import { getState, applyRemote, onLocalChange, setBackupHook, backup, type State } from './store';
import { mergeStates, stable } from './merge';
import { ask } from './ui/kit';
import { go } from './router';

const BASE_KEY = 'kontrol-postavok:sync-base';
type Base = { version: number; data: State };

export type SyncStatus = { kind: 'idle' | 'syncing' | 'synced' | 'offline' | 'error'; at?: number; message?: string };
let status: SyncStatus = { kind: 'idle' };
const statusListeners = new Set<() => void>();
function setStatus(s: SyncStatus) { status = s; statusListeners.forEach((l) => l()); }
export const useSyncStatus = () =>
  useSyncExternalStore((l) => { statusListeners.add(l); return () => { statusListeners.delete(l); }; }, () => status);

function loadBase(): Base | null {
  try { const raw = localStorage.getItem(BASE_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
let base: Base | null = loadBase();
let baseStr = base ? stable(base.data) : '';
function saveBase(b: Base) {
  base = b; baseStr = stable(b.data);
  try { localStorage.setItem(BASE_KEY, JSON.stringify(b)); } catch { /* нет места: слияние будет менее точным, но данные не теряются */ }
}
export function forgetBase() { base = null; baseStr = ''; try { localStorage.removeItem(BASE_KEY); } catch { /* ignore */ } }

/** Есть изменения, которых ещё нет на сервере. */
export const hasUnsynced = () => !base || stable(getState()) !== baseStr;

const isNetwork = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return !navigator.onLine || /fetch|network|load failed|timeout/i.test(m);
};

let running = false;
let again = false;

export async function syncNow(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  try {
    let guard = 0;
    do { again = false; await syncOnce(); } while (again && ++guard < 5);
  } catch (e) {
    setStatus(isNetwork(e) ? { kind: 'offline' } : { kind: 'error', message: String((e as Error)?.message ?? e) });
  } finally {
    running = false;
  }
}

async function syncOnce() {
  if (!navigator.onLine) { setStatus({ kind: 'offline' }); return; }
  const { data: sess } = await supabase.auth.getSession();
  if (!sess.session) return; // экран входа покажет AuthGate
  setStatus({ kind: 'syncing' });

  const head = await supabase.from('app_state').select('version').maybeSingle();
  if (head.error) throw head.error;
  const local = getState();
  const localStr = stable(local);
  const dirty = !base || localStr !== baseStr;

  // На сервере ещё ничего нет — загружаем данные этого устройства.
  if (!head.data) {
    const ins = await supabase.from('app_state').insert({ data: local, version: 1 });
    if (ins.error) { if (ins.error.code === '23505') { again = true; return; } throw ins.error; }
    saveBase({ version: 1, data: local });
    setStatus({ kind: 'synced', at: Date.now() });
    return;
  }

  // Сервер не менялся с прошлой синхронизации — просто отправляем своё.
  if (base && head.data.version === base.version) {
    if (!dirty) { setStatus({ kind: 'synced', at: Date.now() }); return; }
    const next = base.version + 1;
    const upd = await supabase.from('app_state')
      .update({ data: local, version: next, updated_at: new Date().toISOString() })
      .eq('version', base.version)
      .select('version');
    if (upd.error) throw upd.error;
    if (upd.data.length === 1) { saveBase({ version: next, data: local }); setStatus({ kind: 'synced', at: Date.now() }); }
    else again = true; // другое устройство успело раньше
    return;
  }

  // На сервере новая версия — скачиваем.
  const full = await supabase.from('app_state').select('data, version').single();
  if (full.error) throw full.error;
  const remote = { ...(full.data.data as State) };
  const remoteVersion = full.data.version as number;

  if (!dirty) {
    applyRemote(remote);
    saveBase({ version: remoteVersion, data: remote });
    setStatus({ kind: 'synced', at: Date.now() });
    return;
  }

  // Изменения есть и здесь, и там: сливаем по объектам.
  const { merged, conflicts } = mergeStates(base?.data ?? null, local, remote);
  saveBase({ version: remoteVersion, data: remote });
  applyRemote(merged);
  again = true; // отправить результат слияния
  if (conflicts > 0) {
    backup('Версия с другого устройства (конфликт)', remote);
    void ask({
      title: 'Данные менялись на двух устройствах',
      text: `Совпало изменений: ${conflicts}. Оставлены правки с этого устройства, версия с другого сохранена в резервных копиях.`,
      ok: 'Понятно', cancel: 'Открыть копии',
    }).then((ok) => { if (!ok) go('/backups'); });
  }
}

// ---------- Резервные копии на сервере ----------

export type ServerBackup = { id: number; reason: string; created_at: string };

async function serverBackup(reason: string, data: State) {
  try {
    const { data: sess } = await supabase.auth.getSession();
    if (!sess.session || !navigator.onLine) return;
    await supabase.from('app_backups').insert({ reason, data });
  } catch { /* копия на устройстве уже есть */ }
}

export async function listServerBackups(): Promise<ServerBackup[]> {
  const { data, error } = await supabase.from('app_backups').select('id, reason, created_at').order('created_at', { ascending: false }).limit(60);
  if (error) throw error;
  return data as ServerBackup[];
}

export async function loadServerBackup(id: number): Promise<State> {
  const { data, error } = await supabase.from('app_backups').select('data').eq('id', id).single();
  if (error) throw error;
  return data.data as State;
}

// ---------- Запуск ----------

let timer: number | undefined;
export function scheduleSync(delay = 800) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void syncNow(), delay);
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  onLocalChange(() => scheduleSync());
  setBackupHook((reason, data) => { if (reason !== 'Ежедневная копия') void serverBackup(reason, data); });
  window.addEventListener('online', () => scheduleSync(0));
  window.addEventListener('offline', () => setStatus({ kind: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(0); });
  window.setInterval(() => { if (!document.hidden) void syncNow(); }, 20_000);
  void syncNow();
}
