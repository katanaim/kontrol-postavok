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

/**
 * Трёхстороннее слияние: base — последняя версия, которая была и здесь, и на сервере.
 * Изменено только с одной стороны — берём эту сторону. Изменено с обеих — оставляем
 * версию этого устройства и считаем конфликт (серверную версию вызывающий код сохраняет в копию).
 */
export function mergeStates(base: State | null, local: State, remote: State): { merged: State; conflicts: number } {
  let conflicts = 0;
  const merged: State = { ...local };
  for (const key of COLLECTIONS) {
    type Item = { id: string };
    const b = new Map(((base?.[key] ?? []) as Item[]).map((x) => [x.id, stable(x)]));
    const l = new Map((local[key] as Item[]).map((x) => [x.id, x]));
    const r = new Map((remote[key] as Item[]).map((x) => [x.id, x]));
    const out: Item[] = [];
    for (const id of new Set([...l.keys(), ...r.keys()])) {
      const lv = l.get(id), rv = r.get(id);
      const ls = lv ? stable(lv) : '', rs = rv ? stable(rv) : '', bs = b.get(id) ?? '';
      let v: Item | undefined;
      if (ls === rs) v = lv;
      else if (ls === bs) v = rv;      // менялось только на другом устройстве (или там удалено навсегда)
      else if (rs === bs) v = lv;      // менялось только здесь
      else { v = lv ?? rv; conflicts++; }
      if (v) out.push(v);
    }
    (merged as Record<string, unknown>)[key] = out;
  }
  merged.notified = { ...remote.notified };
  for (const [k, d] of Object.entries(local.notified)) if (!merged.notified[k] || d > merged.notified[k]) merged.notified[k] = d;
  merged.lastBackup = [local.lastBackup, remote.lastBackup].filter(Boolean).sort().pop() ?? null;
  return { merged, conflicts };
}
