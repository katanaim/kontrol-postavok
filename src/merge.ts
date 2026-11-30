// Слияние данных двух устройств. Чистые функции без браузера — их можно проверять в Node.
import type { State } from './store';

/** JSON с отсортированными ключами: база (jsonb) меняет порядок ключей, сравнивать нужно по смыслу. */
export function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.keys(val).sort().reduce<Record<string, unknown>>((o, k) => { o[k] = (val as Record<string, unknown>)[k]; return o; }, {})
      : val,
  ) ?? '';
}

const COLLECTIONS = ['containers', 'orders', 'tasks', 'comments', 'transportHistory'] as const;
type Coll = (typeof COLLECTIONS)[number];
type Rec = Record<string, unknown>;
type Item = Rec & { id: string };

const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);

/** История статуса задачи: объединение записей обеих сторон без повторов, по времени. */
function unionHistory(l: unknown, r: unknown): unknown[] {
  const seen = new Set<string>();
  const out: Rec[] = [];
  for (const h of [...(Array.isArray(l) ? l : []), ...(Array.isArray(r) ? r : [])] as Rec[]) {
    const k = `${String(h?.at)}:${String(h?.to)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
  }
  return out.sort((a, b) => Number(a?.at) - Number(b?.at));
}

/**
 * Трёхстороннее слияние объекта по полям. Поле изменено с одной стороны — берём эту сторону;
 * с обеих одинаково — без конфликта; с обеих по-разному — остаётся значение этого устройства
 * и засчитывается конфликт. История задачи объединяется, вложенные объекты (транспорт)
 * сливаются ещё на один уровень (каждое поле транспорта — целиком).
 */
function mergeFields(b: Rec | undefined, l: Rec, r: Rec, depth: number): { value: Rec; conflict: boolean } {
  const value: Rec = {};
  let conflict = false;
  for (const k of new Set([...Object.keys(l), ...Object.keys(r), ...Object.keys(b ?? {})])) {
    const bv = b?.[k], lv = l[k], rv = r[k];
    const ls = stable(lv), rs = stable(rv), bs = stable(bv);
    let v: unknown;
    if (ls === rs) v = lv;
    else if (ls === bs) v = rv;
    else if (rs === bs) v = lv;
    else if (k === 'history' && (Array.isArray(lv) || Array.isArray(rv))) v = unionHistory(lv, rv);
    else if (depth === 0 && isObj(lv) && isObj(rv) && (bv === undefined || isObj(bv))) {
      const inner = mergeFields(bv as Rec | undefined, lv, rv, depth + 1);
      v = inner.value;
      conflict ||= inner.conflict;
    } else { v = lv; conflict = true; }
    if (v !== undefined) value[k] = v;
  }
  return { value, conflict };
}

/** Родитель объекта: заказ → контейнер, задача → заказ, комментарий → его объект, история транспорта → контейнер. */
function parentOf(coll: Coll, x: Item): { coll: Coll; id: string } | null {
  switch (coll) {
    case 'orders': return { coll: 'containers', id: String(x.containerId) };
    case 'tasks': return { coll: 'orders', id: String(x.orderId) };
    case 'transportHistory': return { coll: 'containers', id: String(x.containerId) };
    case 'comments': {
      const t = x.targetType;
      const c: Coll | null = t === 'container' ? 'containers' : t === 'order' ? 'orders' : t === 'task' ? 'tasks' : null;
      return c ? { coll: c, id: String(x.targetId) } : null;
    }
    default: return null;
  }
}

type Maps = Record<Coll, Map<string, Item>>;
const toMaps = (s: State | null): Maps =>
  Object.fromEntries(COLLECTIONS.map((c) => [c, new Map(((s?.[c] ?? []) as unknown as Item[]).map((x) => [x.id, x]))])) as Maps;

/** Отметки «напоминание отправлено»: по ключам, трёхсторонне. '' — напоминание снова включено (задачу вернули в работу, сменили срок). */
function mergeNotified(b: Record<string, string> | undefined, l: Record<string, string> = {}, r: Record<string, string> = {}) {
  const out: Record<string, string> = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r), ...Object.keys(b ?? {})])) {
    const bv = b?.[k], lv = l[k], rv = r[k];
    let v: string | undefined;
    if (lv === rv) v = lv;
    else if (lv === bv) v = rv;
    else if (rv === bv) v = lv;
    else if (lv === '' || rv === '') v = ''; // повторное включение важнее старой отметки
    else v = [lv, rv].filter((x): x is string => x !== undefined).sort().pop();
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * Трёхстороннее слияние: base — последняя версия, которая была и здесь, и на сервере.
 * Объект изменён только с одной стороны — берём эту сторону. Изменён с обеих — сливаем по полям;
 * конфликт засчитывается, только если одно и то же поле изменено по-разному (остаётся версия
 * этого устройства, серверную версию вызывающий код сохраняет в копию).
 * Удалён навсегда с одной стороны и не тронут с другой — удаляется; изменён с другой — остаётся (конфликт).
 * После слияния не бывает «сирот»: если у заказа/задачи/комментария пропал родитель, он возвращается
 * (из этого устройства, сервера или базы) вместе с остальным содержимым — тоже конфликт.
 */
export function mergeStates(base: State | null, local: State, remote: State): { merged: State; conflicts: number } {
  let conflicts = 0;
  const B = toMaps(base), L = toMaps(local), R = toMaps(remote);
  const out = {} as Maps;

  for (const key of COLLECTIONS) {
    const res = new Map<string, Item>();
    for (const id of new Set([...L[key].keys(), ...R[key].keys()])) {
      const lv = L[key].get(id), rv = R[key].get(id), bv = B[key].get(id);
      const ls = lv ? stable(lv) : '', rs = rv ? stable(rv) : '', bs = bv ? stable(bv) : '';
      let v: Item | undefined;
      if (ls === rs) v = lv;
      else if (ls === bs) v = rv;                 // менялось только на другом устройстве (или там удалено навсегда)
      else if (rs === bs) v = lv;                 // менялось только здесь (или здесь удалено навсегда)
      else if (!lv || !rv) { v = lv ?? rv; conflicts++; } // удалено с одной стороны, изменено с другой — не теряем
      else {
        const m = mergeFields(bv, lv, rv, 0);
        v = m.value as Item;
        if (m.conflict) conflicts++;
      }
      if (v) res.set(id, v);
    }
    out[key] = res;
  }

  // Целостность: родители «сирот» возвращаются, а у вернувшихся родителей — их содержимое.
  for (let changed = true; changed;) {
    changed = false;
    for (const key of COLLECTIONS) {
      for (const x of [...out[key].values()]) {
        const p = parentOf(key, x);
        if (!p || out[p.coll].has(p.id)) continue;
        const found = L[p.coll].get(p.id) ?? R[p.coll].get(p.id) ?? B[p.coll].get(p.id);
        if (!found) continue; // родителя нет нигде — так было и до слияния
        out[p.coll].set(p.id, found);
        conflicts++;
        changed = true;
      }
    }
    // Родителя удалили навсегда на одной стороне (S), но он остался: возвращаем его содержимое с другой стороны (O).
    for (const [S, O] of [[L, R], [R, L]] as const) {
      for (const key of COLLECTIONS) {
        for (const x of O[key].values()) {
          if (out[key].has(x.id) || S[key].has(x.id)) continue;
          const p = parentOf(key, x);
          if (!p || !out[p.coll].has(p.id) || S[p.coll].has(p.id)) continue;
          out[key].set(x.id, x);
          changed = true;
        }
      }
    }
  }

  const merged: State = { ...local };
  for (const key of COLLECTIONS) (merged as unknown as Record<string, unknown>)[key] = [...out[key].values()];
  merged.notified = mergeNotified(base?.notified, local.notified, remote.notified);
  merged.lastBackup = [local.lastBackup, remote.lastBackup].filter(Boolean).sort().pop() ?? null;
  return { merged, conflicts };
}
