/**
 * Чек-лист заказа: перетаскивание между этапами (A3-20), раскрытие этапов (A3-N2), клавиатура (A1-63),
 * «Без срока» (A3-29), подсказка к пакету документов (A2-N1), точка текущей задачи на главной (A3-04).
 * Запуск: npx vitest run tests/ui-checklist.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { addCustomTask, getState, orderTasks, toggleTask, wipeLocal, setTransport, addContainer, addOrder, setTaskDue } from '../src/store';
import { planDrop, type BoardGroupInfo } from '../src/ui/Sortable';
import { OrderScreen, applyBoardMove } from '../src/screens/OrderScreen';
import { Home } from '../src/screens/Home';
import { render, unmount, click, key, mutate, newOrder, byTitle, task, stageTitles, setNow, input } from './ui-helpers';

beforeEach(() => {
  wipeLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow(2026, 12, 1);
  location.hash = '';
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

const groups = (open = true): BoardGroupInfo[] => [
  { id: 'start', ids: ['a', 'b', 'c'], open: true },
  { id: 'prep', ids: ['d', 'e'], open },
];

describe('куда встаёт задача при перетаскивании (planDrop)', () => {
  it('внутри этапа — обычная перестановка', () => {
    expect(planDrop(groups(), 'a', { id: 'c', group: 'start', header: false, below: true })).toEqual({ id: 'a', from: 'start', to: 'start', ids: ['b', 'c', 'a'] });
    expect(planDrop(groups(), 'c', { id: 'a', group: 'start', header: false, below: false })?.ids).toEqual(['c', 'a', 'b']);
  });
  it('на задачу другого этапа — перед ней или после неё', () => {
    expect(planDrop(groups(), 'a', { id: 'e', group: 'prep', header: false, below: false })).toEqual({ id: 'a', from: 'start', to: 'prep', ids: ['d', 'a', 'e'] });
    expect(planDrop(groups(), 'a', { id: 'e', group: 'prep', header: false, below: true })?.ids).toEqual(['d', 'e', 'a']);
  });
  it('на заголовок: свёрнутый этап — в конец, раскрытый — в начало', () => {
    expect(planDrop(groups(false), 'b', { id: 'group:prep', group: 'prep', header: true, below: false })?.ids).toEqual(['d', 'e', 'b']);
    expect(planDrop(groups(true), 'b', { id: 'group:prep', group: 'prep', header: true, below: false })?.ids).toEqual(['b', 'd', 'e']);
  });
  it('без изменений — ничего не делаем', () => {
    expect(planDrop(groups(), 'a', { id: 'group:start', group: 'start', header: true, below: false })).toBeNull();
    expect(planDrop(groups(), 'x', { id: 'a', group: 'start', header: false, below: false })).toBeNull();
  });
});

describe('перенос задачи в другой этап (A3-20)', () => {
  it('задача встаёт в нужный этап на нужное место; статус и история сохраняются', () => {
    const o = newOrder();
    const t = byTitle(o, 'Внести предоплату');
    toggleTask(t.id);
    const ship = orderTasks(getState(), o).filter((x) => x.stage === 'ship');
    const groupsNow: BoardGroupInfo[] = ['start', 'ship'].map((id) => ({
      id, ids: orderTasks(getState(), o).filter((x) => x.stage === id).map((x) => x.id), open: true,
    }));
    const m = planDrop(groupsNow, t.id, { id: ship[1].id, group: 'ship', header: false, below: false })!;
    applyBoardMove(m);
    expect(task(t.id).stage).toBe('ship');
    expect(stageTitles(o, 'ship')[1]).toBe('Внести предоплату');
    expect(stageTitles(o, 'ship')).toHaveLength(ship.length + 1);
    expect(task(t.id)).toMatchObject({ done: true });
    expect(task(t.id).history).toHaveLength(1);
  });

  it('все этапы — одна область перетаскивания; Enter на ручке не открывает задачу, Enter на строке — открывает (A1-63)', async () => {
    const o = newOrder();
    const host = await render(createElement(OrderScreen, { id: o }));
    const grips = [...host.querySelectorAll('.grip')];
    expect(grips.length).toBeGreaterThan(0);
    expect(new Set(grips.map((g) => g.getAttribute('aria-describedby'))).size).toBe(1);
    await key(grips[0], 'Enter');
    expect(location.hash).toBe('');
    await key(grips[0], 'Escape');
    const row = host.querySelector('.task-row')!;
    await key(row, 'Enter');
    expect(location.hash).toMatch(/^#\/t\//);
  });
});

describe('этапы чек-листа (A3-N2)', () => {
  it('раскрытые этапы запоминаются для заказа, пока приложение открыто', async () => {
    const o = newOrder();
    let host = await render(createElement(OrderScreen, { id: o }));
    const stage = (title: string) => [...host.querySelectorAll('section.stage')].find((s) => s.querySelector('.stage-title')?.textContent === title)!;
    expect(stage('Отгрузка').classList.contains('is-open')).toBe(false);
    await click(stage('Отгрузка').querySelector('.stage-head'));
    expect(stage('Отгрузка').classList.contains('is-open')).toBe(true);
    await unmount();
    host = await render(createElement(OrderScreen, { id: o }));
    expect(stage('Отгрузка').classList.contains('is-open')).toBe(true);
  });

  it('добавленная задача видна сразу: её этап раскрывается', async () => {
    const o = newOrder();
    const host = await render(createElement(OrderScreen, { id: o }));
    await mutate(() => { addCustomTask(o, 'Позвонить на склад', 'customs', null, ''); });
    const st = [...host.querySelectorAll('section.stage')].find((s) => s.querySelector('.stage-title')?.textContent === 'Таможня и закрытие')!;
    expect(st.classList.contains('is-open')).toBe(true);
    const row = [...st.querySelectorAll('.task-row')].find((r) => r.textContent?.includes('Позвонить на склад'))!;
    // A3-29: своя задача без срока
    expect(row.querySelector('.task-sub')?.textContent).toBe('Без срока');
  });
});

describe('строка задачи', () => {
  it('у «Сделала пакет документов?» видна подсказка, пока задача не выполнена (A2-N1)', async () => {
    const o = newOrder({ chz: true });
    const docs = byTitle(o, 'Сделала пакет документов? УНК точно добавила?');
    setTaskDue(docs.id, '2026-11-20'); // просрочка раскрывает этап
    const host = await render(createElement(OrderScreen, { id: o }));
    const row = () => host.querySelector(`[data-task-id="${docs.id}"]`)!;
    expect(row().querySelector('.task-note')?.textContent).toBe(task(docs.id).note);
    expect(task(docs.id).note.length).toBeGreaterThan(0);
    await click(row().querySelector('.check'));
    expect(row().querySelector('.task-note')).toBeNull();
  });
});

describe('главная', () => {
  it('текущая невыполненная задача — серая точка (tone-active), просроченная — красная; сводка дат на карточке', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз' }), '');
    const b = addOrder(c, input({ name: 'Игрушки' }), '');
    setTaskDue(byTitle(b, 'Завести заказ в 1С').id, '2026-11-20');
    setTransport(c, 'etd', '2026-12-15');
    setTransport(c, 'eta', '2026-12-21');
    const host = await render(createElement(Home));
    const lines = [...host.querySelectorAll('.container-card .line')];
    expect(lines.map((l) => l.className)).toEqual(['line tone-active', 'line tone-overdue']);
    // Сводка вместо строки «ETD · ETA»: всегда четыре значения, пустые — «—».
    expect(host.querySelector('.container-dates')).toBeNull();
    expect([...host.querySelectorAll('.container-facts > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]))
      .toEqual([['Готовность', '—'], ['ETD', '15.12.2026'], ['ETA', '21.12.2026'], ['Загрузка', '—']]);
    expect(a).toBeTruthy();
  });

  it('Enter на ручке карточки не открывает контейнер (A1-63)', async () => {
    addContainer('1', 'Первый');
    const host = await render(createElement(Home));
    await key(host.querySelector('.grip'), 'Enter');
    expect(location.hash).toBe('');
    await key(host.querySelector('.grip'), 'Escape');
    await key(host.querySelector('.container-card'), 'Enter');
    expect(location.hash).toMatch(/^#\/c\//);
  });
});
