// Экраны «Резервные копии», «Корзина» и «Выйти» (src/screens/Other.tsx) в happy-dom.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement } from 'react';

const fake = vi.hoisted(() => {
  const state = {
    server: [] as { id: number; reason: string; created_at: string; data: unknown }[],
    askCalls: [] as { title: string; text?: string; ok: string; cancel?: string }[],
    askAnswer: true as boolean | null,
    session: { user: { id: 'u1' } } as null | { user: { id: string } },
    signOuts: 0,
  };
  const appBackups = {
    insert: async () => ({ data: null, error: null }),
    select: (_cols: string) => ({
      order: () => ({ limit: async (n: number) => ({ data: state.server.slice(0, n).map(({ id, reason, created_at }) => ({ id, reason, created_at })), error: null }) }),
      eq: (_c: string, id: number) => ({ single: async () => ({ data: { data: state.server.find((b) => b.id === id)!.data }, error: null }) }),
    }),
  };
  const appState = {
    select: () => ({ maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: { message: 'no rows' } }) }),
    insert: async () => ({ data: null, error: null }),
  };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: state.session }, error: null }),
      signOut: async () => { state.signOuts++; state.session = null; return { error: null }; },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: (t: string) => (t === 'app_backups' ? appBackups : appState),
  };
  return { state, client };
});

vi.mock('../src/cloud', () => ({
  supabase: fake.client, AUTH_KEY: 'test:auth', hasStoredSession: () => true,
  changePassword: async () => undefined, authErrorText: () => '',
}));
vi.mock('../src/ui/kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/kit')>();
  return {
    ...actual,
    ask: vi.fn(async (o: { title: string; text?: string; ok: string; cancel?: string }) => { fake.state.askCalls.push(o); return fake.state.askAnswer; }),
  };
});

import { render, settle, click, unmount } from './ui-helpers';
import { addContainer, addOrder, addComment, removeComment, backup, getState, wipeLocal, trashItems, listBackups } from '../src/store';
import { BackupsScreen, TrashScreen, SettingsScreen } from '../src/screens/Other';
import { today } from '../src/dates';

const input = { name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null };
const buttonByText = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
const rowsOf = (host: HTMLElement) => [...host.querySelectorAll('.list-row')].map((r) => r.querySelector('.muted')?.textContent);

beforeEach(() => {
  wipeLocal();
  fake.state.server = [];
  fake.state.askCalls = [];
  fake.state.askAnswer = true;
  fake.state.session = { user: { id: 'u1' } };
  fake.state.signOuts = 0;
});
afterEach(async () => { await unmount(); vi.useRealTimers(); });

describe('Экран «Резервные копии»', () => {
  it('один список: копии сервера и копии только этого устройства, новые сверху, без повторов и служебных пометок', async () => {
    const c = addContainer('1', '123 контейнер');
    addOrder(c, input, '');
    const now = Date.now();
    backup('Перед окончательным удалением'); // есть и на сервере (через минуту) — не дублируется
    fake.state.server = [
      { id: 2, reason: 'Перед окончательным удалением', created_at: new Date(now + 60_000).toISOString(), data: getState() },
      { id: 1, reason: 'Ежедневная копия', created_at: new Date(now - 86_400_000).toISOString(), data: getState() },
    ];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now + 10 * 60_000);
    backup('Перед удалением контейнера'); // только на устройстве (сделана без интернета)
    vi.useRealTimers();
    expect(listBackups()).toHaveLength(2);

    const host = await render(createElement(BackupsScreen));
    await settle();
    expect(rowsOf(host)).toEqual(['Перед удалением контейнера', 'Перед окончательным удалением', 'Ежедневная копия']);
    expect(host.textContent).not.toMatch(/сервер|устройств|браузер|синхрон/i);
    expect(buttonByText(host, 'Скачать копию')).toBeDefined();
  });

  it('без интернета — копии устройства и короткая подсказка', async () => {
    addContainer('1', '123 контейнер');
    backup('Перед окончательным удалением');
    const from = fake.client.from;
    fake.client.from = (() => { throw new Error('TypeError: Failed to fetch'); }) as typeof from;
    try {
      const host = await render(createElement(BackupsScreen));
      await settle();
      expect(rowsOf(host)).toEqual(['Перед окончательным удалением']);
      expect(host.textContent).toContain('Нет интернета');
    } finally { fake.client.from = from; }
  });

  it('«Скачать копию» сохраняет текущие данные в файл postavki-ГГГГ-ММ-ДД.json', async () => {
    addOrder(addContainer('1', '123 контейнер'), input, 'заметка');
    let blob: Blob | null = null;
    const create = vi.fn((b: Blob) => { blob = b; return 'blob:copy'; });
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL: create, revokeObjectURL: revoke }));
    let name = '';
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
    try {
      const host = await render(createElement(BackupsScreen));
      await settle();
      await click(buttonByText(host, 'Скачать копию'), 'кнопка «Скачать копию»');
      expect(name).toBe(`postavki-${today()}.json`);
      expect(create).toHaveBeenCalledTimes(1);
      expect(JSON.parse(await blob!.text())).toEqual(JSON.parse(JSON.stringify(getState())));
    } finally {
      clickSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe('Корзина: комментарии', () => {
  it('удалённый комментарий удаляется навсегда с понятным текстом', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input, '');
    addComment('order', o, 'Лишний комментарий');
    const id = getState().comments[0].id;
    removeComment(id);
    expect(trashItems(getState()).map((x) => x.type)).toEqual(['comment']);
    const host = await render(createElement(TrashScreen));
    await click(host.querySelector('[aria-label="Удалить навсегда"]'), 'кнопка «Удалить навсегда»');
    expect(fake.state.askCalls[0].text).toBe('Удалится комментарий. Вернуть будет нельзя.');
    expect(getState().comments).toHaveLength(0);
  });

  it('закрытое окно (Esc) ничего не удаляет', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input, '');
    addComment('order', o, 'Комментарий');
    removeComment(getState().comments[0].id);
    fake.state.askAnswer = null;
    const host = await render(createElement(TrashScreen));
    await click(host.querySelector('[aria-label="Удалить навсегда"]'), 'кнопка «Удалить навсегда»');
    expect(getState().comments).toHaveLength(1);
  });
});

describe('Настройки: «Выйти на этом устройстве»', () => {
  it('после подтверждения — выход и очистка устройства; закрытое окно — ничего не делает', async () => {
    addOrder(addContainer('1', '123 контейнер'), input, '');
    const host = await render(createElement(SettingsScreen));
    fake.state.askAnswer = null;
    await click(buttonByText(host, 'Выйти на этом устройстве'), 'кнопка «Выйти»');
    await settle();
    expect(fake.state.signOuts).toBe(0);
    expect(getState().containers).toHaveLength(1);

    fake.state.askAnswer = true;
    await click(buttonByText(host, 'Выйти на этом устройстве'), 'кнопка «Выйти»');
    for (let i = 0; i < 5 && fake.state.signOuts === 0; i++) await settle();
    expect(fake.state.signOuts).toBe(1);
    expect(getState().containers).toHaveLength(0);
    expect(listBackups()).toHaveLength(0);
  });
});
