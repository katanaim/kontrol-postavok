import { useEffect, useLayoutEffect, useState } from 'react';

export type Route =
  | { name: 'home' } | { name: 'tasks' } | { name: 'settings' }
  | { name: 'archive' } | { name: 'trash' } | { name: 'backups' }
  | { name: 'container'; id: string } | { name: 'transport'; id: string }
  | { name: 'order'; id: string; focus?: string } | { name: 'task'; id: string };

/** '#/o/<id>?focus=<taskId>' → { name: 'order', id, focus }. */
export function parse(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const p = path.split('/').filter(Boolean);
  const params = new URLSearchParams(query);
  switch (p[0]) {
    case 'tasks': return { name: 'tasks' };
    case 'settings': return { name: 'settings' };
    case 'archive': return { name: 'archive' };
    case 'trash': return { name: 'trash' };
    case 'backups': return { name: 'backups' };
    case 'c': return p[2] === 'transport' ? { name: 'transport', id: p[1] } : { name: 'container', id: p[1] };
    case 'o': {
      const focus = params.get('focus');
      return focus ? { name: 'order', id: p[1], focus } : { name: 'order', id: p[1] };
    }
    case 't': return { name: 'task', id: p[1] };
    default: return { name: 'home' };
  }
}

/** Адрес заказа с выделенной задачей внутри него. */
export const orderLink = (orderId: string, focusTaskId?: string) => `/o/${orderId}${focusTaskId ? `?focus=${encodeURIComponent(focusTaskId)}` : ''}`;

let depth = 0;
// Переход вперёд (go) открывает экран сверху; «Назад» возвращает прежнюю прокрутку.
let forward = false;
const scrollByHash = new Map<string, number>();

export const go = (path: string) => {
  if (location.hash === '#' + path) return;
  depth++;
  forward = true;
  location.hash = path;
};
/** Назад по истории внутри приложения, иначе — на родительский экран. */
export const back = (fallback: string) => {
  if (depth > 0) { depth--; history.back(); }
  else location.replace('#' + fallback);
};

/** Убрать из адреса одноразовую часть (например, ?focus=) без нового шага в истории. */
export function replaceHash(path: string) {
  try { history.replaceState(history.state, '', location.pathname + location.search + '#' + path); } catch { /* ignore */ }
}

const hashOf = (url: string | undefined) => {
  if (!url) return null;
  const i = url.indexOf('#');
  return i < 0 ? '' : url.slice(i);
};

export function useRoute() {
  const [st, setSt] = useState(() => ({ r: parse(location.hash), y: 0, n: 0 }));
  useEffect(() => {
    const on = (e: HashChangeEvent) => {
      // Экран ещё не перерисован: запоминаем прокрутку того, с которого уходим.
      const old = hashOf(e.oldURL);
      if (old != null) scrollByHash.set(old, window.scrollY);
      const y = forward ? 0 : scrollByHash.get(location.hash) ?? 0;
      forward = false;
      setSt((p) => ({ r: parse(location.hash), y, n: p.n + 1 }));
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useLayoutEffect(() => {
    if (!st.n) return;
    try { window.scrollTo(0, st.y); } catch { /* ignore */ }
  }, [st.n, st.y]);
  return st.r;
}
