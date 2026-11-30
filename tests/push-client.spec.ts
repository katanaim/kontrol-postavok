// Push на устройстве (src/push.ts): включение по нажатию, подписка и её сохранение на сервере,
// выключение, восстановление при запуске, определение iPhone/iPad.
// Браузер подменён: Notification, PushManager, navigator.serviceWorker; сервер Supabase — в памяти.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(), // push_subscriptions на «сервере»
  upsertError: null as null | { message: string },
  deleteError: false,
  invokes: [] as { name: string; body: unknown }[],
}));

vi.mock('../src/cloud', () => ({
  AUTH_KEY: 'test:auth',
  hasStoredSession: () => true,
  supabase: {
    from: (table: string) => {
      if (table !== 'push_subscriptions') throw new Error(`неожиданная таблица ${table}`);
      return {
        upsert: async (row: Record<string, unknown>, opts: { onConflict?: string }) => {
          if (opts?.onConflict !== 'endpoint') throw new Error('upsert без onConflict: endpoint');
          if (fake.upsertError) return { data: null, error: fake.upsertError };
          const ep = row.endpoint as string;
          fake.rows.set(ep, { ...(fake.rows.get(ep) ?? { created_at: 'now' }), ...row });
          return { data: null, error: null };
        },
        delete: () => ({
          eq: async (col: string, value: string) => {
            if (col !== 'endpoint') throw new Error('удаление не по endpoint');
            if (fake.deleteError) throw new TypeError('Failed to fetch');
            fake.rows.delete(value);
            return { data: null, error: null };
          },
        }),
      };
    },
    functions: {
      invoke: async (name: string, opts: { body: unknown }) => { fake.invokes.push({ name, body: opts.body }); return { data: { ok: true }, error: null }; },
    },
  },
}));

import {
  enablePush, disablePush, refreshPush, pushStatus, isPushActive, isNotifyMuted, PUSH_KEY, OFF_KEY,
} from '../src/push';
import { VAPID_PUBLIC_KEY } from '../src/config';

// ---------- Браузер ----------

let answer: NotificationPermission = 'granted'; // что пользователь ответит на запрос разрешения
class FakeNotification {
  static permission: NotificationPermission = 'default';
  static requestPermission = vi.fn((cb?: (p: NotificationPermission) => void) => {
    if (answer !== 'default') FakeNotification.permission = answer;
    cb?.(FakeNotification.permission);
    return Promise.resolve(FakeNotification.permission);
  });
}

type FakeSub = {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
  unsubscribe: ReturnType<typeof vi.fn>;
};
let browserSub: FakeSub | null = null;
let subscribeFails = false;
let counter = 0;

function makeSub(endpoint: string, key: ArrayBuffer | null): FakeSub {
  const sub: FakeSub = {
    endpoint,
    options: { applicationServerKey: key },
    toJSON: () => ({ endpoint, keys: { p256dh: `p256dh-${endpoint.slice(-1)}`, auth: `auth-${endpoint.slice(-1)}` } }),
    unsubscribe: vi.fn(async () => { if (browserSub === sub) browserSub = null; return true; }),
  };
  return sub;
}

const pushManager = {
  getSubscription: vi.fn(async () => browserSub),
  subscribe: vi.fn(async (opts: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
    if (subscribeFails) throw new DOMException('Нужно действие пользователя', 'NotAllowedError');
    const key = opts.applicationServerKey;
    browserSub = makeSub(`https://push.example/sub${++counter}`, key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer);
    return browserSub;
  }),
};
const reg = { active: {}, pushManager };

function vapidBytes() {
  const b64 = VAPID_PUBLIC_KEY.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

/** Браузер с push (Chrome, Edge, Firefox, Safari 16+, приложение с экрана «Домой» на iOS 16.4+). */
function pushBrowser(permission: NotificationPermission = 'default') {
  FakeNotification.permission = permission;
  vi.stubGlobal('Notification', FakeNotification);
  vi.stubGlobal('PushManager', class {});
}

function setNavigator(prop: string, value: unknown) {
  Object.defineProperty(navigator, prop, { configurable: true, get: () => value });
}
const overridden = ['userAgent', 'maxTouchPoints', 'standalone', 'onLine'];

const flag = () => localStorage.getItem(PUSH_KEY);
const savedEndpoint = () => (JSON.parse(flag() ?? 'null') as { endpoint: string | null } | null)?.endpoint ?? null;

beforeEach(() => {
  localStorage.removeItem(PUSH_KEY);
  localStorage.removeItem(OFF_KEY);
  fake.rows.clear();
  fake.upsertError = null;
  fake.deleteError = false;
  fake.invokes = [];
  answer = 'granted';
  browserSub = null;
  subscribeFails = false;
  counter = 0;
  FakeNotification.requestPermission.mockClear();
  pushManager.getSubscription.mockClear();
  pushManager.subscribe.mockClear();
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: vi.fn(async () => reg), ready: Promise.resolve(reg) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const p of overridden) delete (navigator as unknown as Record<string, unknown>)[p];
});

describe('включение', () => {
  it('браузер без уведомлений — раздела нет', () => {
    expect('PushManager' in window).toBe(false);
    expect('Notification' in window).toBe(false);
    expect(pushStatus()).toBe('unsupported');
  });

  it('разрешение запрашивается сразу, подписка с ключом VAPID сохраняется на сервере с часовым поясом, приходит проверочное уведомление', async () => {
    pushBrowser('default');
    expect(pushStatus()).toBe('off');
    const p = enablePush();
    // Запрос разрешения — синхронно, ещё в обработчике нажатия (до первого await).
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(await p).toBe('on');

    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    const opts = pushManager.subscribe.mock.calls[0][0];
    expect(opts.userVisibleOnly).toBe(true);
    expect([...opts.applicationServerKey]).toEqual([...vapidBytes()]);
    expect(opts.applicationServerKey).toHaveLength(65);
    expect(opts.applicationServerKey[0]).toBe(4); // несжатая точка P-256

    const row = fake.rows.get('https://push.example/sub1')!;
    expect(row).toMatchObject({ endpoint: 'https://push.example/sub1', p256dh: 'p256dh-1', auth: 'auth-1', tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(typeof row.updated_at).toBe('string');
    expect(row).not.toHaveProperty('user_id'); // владельца подставляет база (auth.uid())

    expect(pushStatus()).toBe('on');
    expect(isPushActive()).toBe(true);
    await vi.waitFor(() => expect(fake.invokes).toEqual([{ name: 'send-reminders', body: { action: 'test', endpoint: 'https://push.example/sub1' } }]));
  });

  it('разрешение уже есть — повторно не спрашиваем', async () => {
    pushBrowser('granted');
    expect(await enablePush()).toBe('on');
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  it('запретили — ничего не подписываем, статус «выключены в настройках браузера»', async () => {
    pushBrowser('default');
    answer = 'denied';
    expect(await enablePush()).toBe('denied');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(fake.rows.size).toBe(0);
    expect(pushStatus()).toBe('denied');
  });

  it('закрыли запрос без ответа — можно нажать ещё раз', async () => {
    pushBrowser('default');
    answer = 'default';
    expect(await enablePush()).toBe('dismissed');
    expect(pushStatus()).toBe('off');
    answer = 'granted';
    expect(await enablePush()).toBe('on');
  });

  it('сервер не сохранил подписку — не включено (напоминания показывает сам сайт), ошибка видна', async () => {
    pushBrowser('granted');
    fake.upsertError = { message: 'permission denied for table push_subscriptions' };
    expect(await enablePush()).toBe('error');
    expect(isPushActive()).toBe(false);
    expect(pushStatus()).toBe('off');
    fake.upsertError = { message: 'TypeError: Failed to fetch' };
    expect(await enablePush()).toBe('offline');
    expect(isPushActive()).toBe(false);
    fake.upsertError = null;
    expect(await enablePush()).toBe('on');
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1); // подписка в браузере одна и та же
  });

  it('прежняя подписка с нашим ключом используется повторно, с чужим ключом — заменяется', async () => {
    pushBrowser('granted');
    browserSub = makeSub('https://push.example/same', vapidBytes().buffer as ArrayBuffer);
    expect(await enablePush()).toBe('on');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(savedEndpoint()).toBe('https://push.example/same');

    const stale = makeSub('https://push.example/stale', new Uint8Array(65).fill(7).buffer);
    browserSub = stale;
    expect(await enablePush()).toBe('on');
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(savedEndpoint()).toBe('https://push.example/sub1');
    await vi.waitFor(() => expect([...fake.rows.keys()]).toEqual(['https://push.example/sub1'])); // старая строка удалена
  });
});

describe('выключение', () => {
  it('отписка в браузере, строка на сервере удалена, сайт тоже молчит; включение снова — работает', async () => {
    pushBrowser('granted');
    await enablePush();
    const sub = browserSub!;
    await disablePush();
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(fake.rows.size).toBe(0);
    expect(isPushActive()).toBe(false);
    expect(isNotifyMuted()).toBe(true);
    expect(pushStatus()).toBe('off');
    expect(await enablePush()).toBe('on');
    expect(isNotifyMuted()).toBe(false);
    expect(savedEndpoint()).toBe('https://push.example/sub2');
  });

  it('без интернета: выключено на устройстве сразу, ошибка удаления не мешает', async () => {
    pushBrowser('granted');
    await enablePush();
    fake.deleteError = true;
    await expect(disablePush()).resolves.toBeUndefined();
    expect(isPushActive()).toBe(false);
    expect(isNotifyMuted()).toBe(true);
  });
});

describe('при запуске сайта (refreshPush)', () => {
  it('уведомления не включали — ничего не делает', async () => {
    pushBrowser('granted');
    await refreshPush();
    expect(pushManager.getSubscription).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(fake.rows.size).toBe(0);
  });

  it('обновляет часовой пояс устройства на сервере', async () => {
    pushBrowser('granted');
    await enablePush();
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone: 'Asia/Yekaterinburg' };
    });
    await refreshPush();
    expect(fake.rows.get('https://push.example/sub1')!.tz).toBe('Asia/Yekaterinburg');
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(isPushActive()).toBe(true);
  });

  it('браузер потерял подписку — новая оформляется без запроса, старая строка удаляется', async () => {
    pushBrowser('granted');
    await enablePush();
    browserSub = null;
    await refreshPush();
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    expect(savedEndpoint()).toBe('https://push.example/sub2');
    expect([...fake.rows.keys()]).toEqual(['https://push.example/sub2']);
    expect(isPushActive()).toBe(true);
  });

  it('разрешение отозвали в настройках — push выключен, строка удалена; вернули разрешение — восстановится сам', async () => {
    pushBrowser('granted');
    await enablePush();
    FakeNotification.permission = 'denied';
    browserSub = null; // браузер отменяет подписку вместе с разрешением
    await refreshPush();
    expect(isPushActive()).toBe(false);
    expect(fake.rows.size).toBe(0);
    expect(pushStatus()).toBe('denied');
    FakeNotification.permission = 'granted';
    await refreshPush();
    expect(isPushActive()).toBe(true);
    expect(fake.rows.size).toBe(1);
  });

  it('подписку не восстановить без нажатия — напоминания снова показывает сам сайт, кнопка «Включить» доступна', async () => {
    pushBrowser('granted');
    await enablePush();
    browserSub = null;
    subscribeFails = true;
    await refreshPush();
    expect(isPushActive()).toBe(false);
    expect(pushStatus()).toBe('off');
  });

  it('без интернета прежняя подписка остаётся в силе', async () => {
    pushBrowser('granted');
    await enablePush();
    fake.upsertError = { message: 'Failed to fetch' };
    await refreshPush();
    expect(isPushActive()).toBe(true);
  });

  it('после «Выключить» при запуске ничего не включается само', async () => {
    pushBrowser('granted');
    await enablePush();
    await disablePush();
    await refreshPush();
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(fake.rows.size).toBe(0);
  });

  it('одновременные запуски не дублируют подписку', async () => {
    pushBrowser('granted');
    await enablePush();
    browserSub = null;
    await Promise.all([refreshPush(), refreshPush(), refreshPush()]);
    expect(pushManager.subscribe).toHaveBeenCalledTimes(2);
  });
});

describe('iPhone, iPad и старые браузеры', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

  it('Safari на iPhone (не с экрана «Домой») — подсказка добавить на экран «Домой»', () => {
    setNavigator('userAgent', IPHONE);
    expect(pushStatus()).toBe('ios-install');
  });

  it('iPad представляется Mac\'ом с сенсорным экраном — тоже подсказка', () => {
    setNavigator('userAgent', IPAD);
    setNavigator('maxTouchPoints', 5);
    expect(pushStatus()).toBe('ios-install');
    setNavigator('maxTouchPoints', 0); // настоящий Mac — раздела без push нет
    expect(pushStatus()).toBe('unsupported');
  });

  it('с экрана «Домой», но iOS старше 16.4 — подсказка обновить iOS', () => {
    setNavigator('userAgent', IPHONE);
    setNavigator('standalone', true);
    expect(pushStatus()).toBe('ios-update');
  });

  it('с экрана «Домой» на iOS 16.4+ (push есть) — обычное включение', async () => {
    setNavigator('userAgent', IPHONE);
    setNavigator('standalone', true);
    pushBrowser('default');
    expect(pushStatus()).toBe('off');
    expect(await enablePush()).toBe('on');
    expect(pushStatus()).toBe('on');
  });

  it('браузер с уведомлениями, но без push — уведомления сайта, пока он открыт', async () => {
    FakeNotification.permission = 'default';
    vi.stubGlobal('Notification', FakeNotification);
    expect(pushStatus()).toBe('local-off');
    expect(await enablePush()).toBe('local-on');
    expect(pushStatus()).toBe('local-on');
    await disablePush();
    expect(pushStatus()).toBe('local-off');
    expect(isNotifyMuted()).toBe(true);
    FakeNotification.permission = 'denied';
    expect(pushStatus()).toBe('denied');
  });
});

describe('запуск сайта вызывает refreshPush (notify.startReminders)', () => {
  it('часовой пояс уходит на сервер при открытии сайта', async () => {
    pushBrowser('granted');
    await enablePush();
    fake.rows.get('https://push.example/sub1')!.tz = 'старый';
    vi.resetModules();
    const notify = await import('../src/notify');
    notify.startReminders();
    for (let i = 0; i < 20 && fake.rows.get('https://push.example/sub1')!.tz === 'старый'; i++) await new Promise((r) => setTimeout(r, 0));
    expect(fake.rows.get('https://push.example/sub1')!.tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
