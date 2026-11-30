// Настройки → «Уведомления» (src/screens/Other.tsx) в happy-dom: что видит пользователь на разных устройствах.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';

const fake = vi.hoisted(() => ({ rows: new Map<string, unknown>(), upsertError: null as null | { message: string } }));

vi.mock('../src/cloud', () => {
  const noRows = { data: null, error: null };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u1' } } }, error: null }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: (table: string) => (table === 'push_subscriptions'
      ? {
        upsert: async (row: { endpoint: string }) => {
          if (fake.upsertError) return { data: null, error: fake.upsertError };
          fake.rows.set(row.endpoint, row);
          return noRows;
        },
        delete: () => ({ eq: async (_c: string, v: string) => { fake.rows.delete(v); return noRows; } }),
      }
      : {
        select: () => ({ maybeSingle: async () => noRows, single: async () => ({ data: null, error: { message: 'нет' } }) }),
        insert: async () => noRows,
      }),
    functions: { invoke: async () => ({ data: { ok: true }, error: null }) },
  };
  return { supabase: client, AUTH_KEY: 'test:auth', hasStoredSession: () => true, changePassword: async () => undefined, authErrorText: () => '' };
});

import { render, settle, click, unmount, buttonByText } from './ui-helpers';
import { SettingsScreen } from '../src/screens/Other';
import { PUSH_KEY, OFF_KEY } from '../src/push';
import { wipeLocal } from '../src/store';

let answer: NotificationPermission = 'granted';
class FakeNotification {
  static permission: NotificationPermission = 'default';
  static requestPermission = async () => {
    if (answer !== 'default') FakeNotification.permission = answer;
    return FakeNotification.permission;
  };
}
let browserSub: { endpoint: string; options: { applicationServerKey: null }; toJSON: () => unknown; unsubscribe: () => Promise<boolean> } | null = null;
const reg = {
  active: {},
  pushManager: {
    getSubscription: async () => browserSub,
    subscribe: async () => {
      const endpoint = 'https://push.example/1';
      browserSub = { endpoint, options: { applicationServerKey: null }, toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { browserSub = null; return true; } };
      return browserSub;
    },
  },
};

function pushBrowser(permission: NotificationPermission) {
  FakeNotification.permission = permission;
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('PushManager', class {});
}
const section = (host: HTMLElement) =>
  [...host.querySelectorAll('section')].find((s) => s.querySelector('.section-title')?.textContent === 'Уведомления');

beforeEach(() => {
  wipeLocal();
  localStorage.removeItem(PUSH_KEY);
  localStorage.removeItem(OFF_KEY);
  fake.rows.clear();
  fake.upsertError = null;
  answer = 'granted';
  browserSub = null;
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => reg, ready: Promise.resolve(reg) } });
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).userAgent;
});

describe('Настройки → Уведомления', () => {
  it('браузер без уведомлений — раздела нет', async () => {
    const host = await render(createElement(SettingsScreen));
    expect(section(host)).toBeUndefined();
  });

  it('iPhone в Safari — инструкция «На экран Домой» вместо кнопки', async () => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });
    const host = await render(createElement(SettingsScreen));
    const s = section(host)!;
    expect(s).toBeDefined();
    expect(s.textContent).toContain('Чтобы получать уведомления на iPhone: Поделиться → На экран «Домой», затем откройте сайт с иконки и включите их здесь.');
    expect(s.querySelector('button')).toBeNull();
  });

  it('включить → «Включены» и «Выключить на этом устройстве» → выключить → снова «Включить уведомления»', async () => {
    pushBrowser('default');
    const host = await render(createElement(SettingsScreen));
    const s = () => section(host)!;
    expect(s().textContent).toContain('Приходят в выбранное время (по умолчанию в 11:00), даже когда сайт закрыт.');
    await click(buttonByText(s(), 'Включить уведомления'), 'кнопка «Включить уведомления»');
    for (let i = 0; i < 10 && !s().textContent?.includes('Включены'); i++) await settle();
    expect(s().querySelector('.row-value')?.textContent).toBe('Включены');
    expect(fake.rows.has('https://push.example/1')).toBe(true);

    await click(buttonByText(s(), 'Выключить на этом устройстве'), 'кнопка «Выключить»');
    for (let i = 0; i < 10 && !buttonByText(s(), 'Включить уведомления'); i++) await settle();
    expect(buttonByText(s(), 'Включить уведомления')).toBeDefined();
    expect(fake.rows.size).toBe(0);
  });

  it('запрещены в браузере — «Выключены в настройках браузера»', async () => {
    pushBrowser('denied');
    const host = await render(createElement(SettingsScreen));
    expect(section(host)!.querySelector('.row-value')?.textContent).toBe('Выключены в настройках браузера');
    expect(buttonByText(section(host)!, 'Включить уведомления')).toBeUndefined();
  });

  it('не получилось сохранить подписку — понятная ошибка, кнопка остаётся', async () => {
    pushBrowser('granted');
    fake.upsertError = { message: 'server error' };
    const host = await render(createElement(SettingsScreen));
    await click(buttonByText(section(host)!, 'Включить уведомления'));
    for (let i = 0; i < 10 && !section(host)!.querySelector('[role=alert]'); i++) await settle();
    expect(section(host)!.querySelector('[role=alert]')?.textContent).toBe('Не получилось включить. Попробуйте ещё раз.');
    expect(buttonByText(section(host)!, 'Включить уведомления')).toBeDefined();
  });

  it('браузер без push — уведомления «пока сайт открыт»', async () => {
    FakeNotification.permission = 'granted';
    vi.stubGlobal('Notification', FakeNotification);
    const host = await render(createElement(SettingsScreen));
    const s = section(host)!;
    expect(s.querySelector('.row-value')?.textContent).toBe('Включены');
    expect(s.textContent).toContain('Приходят в выбранное время (по умолчанию в 11:00), пока сайт открыт.');
  });
});
