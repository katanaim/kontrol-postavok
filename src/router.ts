import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' } | { name: 'tasks' } | { name: 'settings' }
  | { name: 'archive' } | { name: 'trash' } | { name: 'backups' }
  | { name: 'container'; id: string } | { name: 'transport'; id: string }
  | { name: 'order'; id: string } | { name: 'task'; id: string };

export function parse(hash: string): Route {
  const p = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (p[0]) {
    case 'tasks': return { name: 'tasks' };
    case 'settings': return { name: 'settings' };
    case 'archive': return { name: 'archive' };
    case 'trash': return { name: 'trash' };
    case 'backups': return { name: 'backups' };
    case 'c': return p[2] === 'transport' ? { name: 'transport', id: p[1] } : { name: 'container', id: p[1] };
    case 'o': return { name: 'order', id: p[1] };
    case 't': return { name: 'task', id: p[1] };
    default: return { name: 'home' };
  }
}

let depth = 0;
export const go = (path: string) => { depth++; location.hash = path; };
/** Назад по истории внутри приложения, иначе — на родительский экран. */
export const back = (fallback: string) => {
  if (depth > 0) { depth--; history.back(); }
  else location.replace('#' + fallback);
};

export function useRoute() {
  const [r, setR] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => {
      setR(parse(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
