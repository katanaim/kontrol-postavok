// Служебный обработчик public/sw-notify.js: push с сервера показывает уведомление, нажатие открывает экран.
// Файл выполняется как есть в подменённом окружении service worker (self.registration, self.clients).
import { describe, it, expect, vi } from 'vitest';
import code from '../public/sw-notify.js?raw';

const SCOPE = 'https://katanaim.github.io/kontrol-postavok/';

type Handler = (e: unknown) => void;
function loadSW() {
  const handlers: Record<string, Handler> = {};
  const self = {
    registration: { scope: SCOPE, showNotification: vi.fn(async () => undefined) },
    clients: { matchAll: vi.fn(async () => [] as unknown[]), openWindow: vi.fn(async () => null) },
    addEventListener: (type: string, fn: Handler) => { handlers[type] = fn; },
  };
  new Function('self', code)(self);
  return { self, handlers };
}

function push(handlers: Record<string, Handler>, data: { json: () => unknown; text: () => string } | null) {
  let waited: Promise<unknown> | undefined;
  handlers.push({ data, waitUntil: (p: Promise<unknown>) => { waited = p; } });
  return waited;
}
const jsonData = (v: unknown) => ({ json: () => v, text: () => JSON.stringify(v) });

describe('sw-notify.js: push', () => {
  it('напоминание с сервера: заголовок, текст, tag с повторным оповещением, значок от области сайта, экран для нажатия', async () => {
    const { self, handlers } = loadSW();
    await push(handlers, jsonData({ title: '123 контейнер — Сделать этикетки', body: 'Просрочено', tag: 'task:t1', url: '#/t/t1' }));
    expect(self.registration.showNotification).toHaveBeenCalledWith('123 контейнер — Сделать этикетки', {
      body: 'Просрочено', tag: 'task:t1', renotify: true, icon: `${SCOPE}icon-192.png`, data: { url: '#/t/t1' },
    });
  });

  it('без данных или с повреждёнными данными — всё равно показывает уведомление (иначе Safari отзовёт подписку)', async () => {
    const { self, handlers } = loadSW();
    await push(handlers, null);
    await push(handlers, { json: () => { throw new SyntaxError('not json'); }, text: () => 'Проверка' });
    await push(handlers, jsonData('строка'));
    const calls = self.registration.showNotification.mock.calls as unknown as [string, Record<string, unknown>][];
    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual(['Контроль поставок', { body: '', icon: `${SCOPE}icon-192.png`, data: { url: '#/' } }]);
    expect(calls[1][1].body).toBe('Проверка');
    expect(calls.every(([, o]) => !('renotify' in o))).toBe(true); // renotify без tag браузер отвергает
  });

  it('нажатие открывает экран задачи по адресу сайта (с учётом /kontrol-postavok/)', async () => {
    const { self, handlers } = loadSW();
    let waited: Promise<unknown> | undefined;
    const close = vi.fn();
    handlers.notificationclick({ notification: { close, data: { url: '#/t/t1' } }, waitUntil: (p: Promise<unknown>) => { waited = p; } });
    await waited;
    expect(close).toHaveBeenCalled();
    expect(self.clients.openWindow).toHaveBeenCalledWith(`${SCOPE}#/t/t1`);
  });
});
