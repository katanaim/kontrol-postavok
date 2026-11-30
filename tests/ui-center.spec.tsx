/**
 * Центр задач: порядок внутри карточки (A3-53), строки «дата готовности» (A3-47, A2-47), без даты просрочки (A3-55),
 * переход к задаче внутри заказа (A3-57), смена дня без перезагрузки (A3-54).
 * Запуск: npx vitest run tests/ui-center.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import { act } from 'react';
import { addContainer, addOrder, getState, orderTasks, reorderStage, setTaskDue, setOrderStatus, toggleTask, wipeLocal } from '../src/store';
import { TasksScreen, centerData, centerCount } from '../src/screens/TasksScreen';
import { OrderScreen } from '../src/screens/OrderScreen';
import { TaskScreen } from '../src/screens/TaskScreen';
import { parse } from '../src/router';
import { render, unmount, click, settle, byTitle, setNow, input, buttonByText } from './ui-helpers';

beforeEach(() => {
  wipeLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow(2026, 12, 10, 9);
  location.hash = '';
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

const cards = (host: HTMLElement, section: string) => {
  const sec = [...host.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === section);
  return [...(sec?.querySelectorAll('.center-card') ?? [])].map((card) => ({
    c: card.querySelector('.center-head b')?.textContent,
    rows: [...card.querySelectorAll('.center-task-title')].map((x) => x.textContent),
  }));
};

describe('порядок задач в карточке контейнера (A3-53)', () => {
  it('по сроку, затем по порядку заказов, затем по чек-листу своего заказа', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз' }), '');
    const b = addOrder(c, input({ name: 'Посуда' }), '');
    const erpA = byTitle(a, 'Завести заказ в 1С');
    const prepayA = byTitle(a, 'Внести предоплату');
    const erpB = byTitle(b, 'Завести заказ в 1С');
    const packB = byTitle(b, 'Согласовать упаковку / логотип / открытку');
    // В заказе «Синий глаз» предоплату перетащили выше «Завести заказ в 1С».
    const startA = orderTasks(getState(), a).filter((t) => t.stage === 'start').map((t) => t.id);
    reorderStage([prepayA.id, ...startA.filter((x) => x !== prepayA.id)]);
    for (const t of [erpB, erpA, prepayA]) setTaskDue(t.id, '2026-12-10');
    setTaskDue(packB.id, '2026-12-08'); // просрочена — в другом разделе
    const host = await render(createElement(TasksScreen));
    expect(cards(host, 'Сегодня')).toEqual([{ c: '123 контейнер', rows: ['Внести предоплату', 'Завести заказ в 1С', 'Завести заказ в 1С'] }]);
    // первые две строки — заказ «Синий глаз» (он выше в контейнере), третья — «Посуда»
    const rows = [...host.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Сегодня')!.querySelectorAll('.center-task');
    await click(rows[2]);
    expect(location.hash).toBe(`#/o/${b}?focus=${erpB.id}`);
  });

  it('более ранний срок — выше, независимо от заказа', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Синий глаз' }), '');
    const b = addOrder(c, input({ name: 'Посуда' }), '');
    setTaskDue(byTitle(a, 'Сделать этикетки').id, '2026-12-07');
    setTaskDue(byTitle(b, 'Завести заказ в 1С').id, '2026-12-05');
    const host = await render(createElement(TasksScreen));
    expect(cards(host, 'Просрочено')[0].rows).toEqual(['Завести заказ в 1С', 'Сделать этикетки']);
    // A3-55: рядом с просроченной задачей нет даты
    expect(host.querySelector('.center-task')?.textContent).toBe('Завести заказ в 1С');
    expect(host.textContent).not.toMatch(/\d\d\.\d\d/);
  });
});

describe('строки «дата готовности» (A3-47, A2-47)', () => {
  it('только действующие заказы; считаются в «Сегодня»; карточки — в порядке главного экрана; с новинками — «получить образцы»', async () => {
    const c1 = addContainer('1', 'Первый');
    const c2 = addContainer('2', 'Второй');
    const c3 = addContainer('3', 'Третий');
    const o1 = addOrder(c1, input({ name: 'Посуда' }), '');
    addOrder(c2, input({ name: 'Игрушки', novelties: true, readyAt: '2026-12-10' }), '');
    const done = addOrder(c2, input({ name: 'Текстиль', readyAt: '2026-12-10' }), '');
    for (const t of orderTasks(getState(), done)) toggleTask(t.id);
    setOrderStatus(done, 'done');
    const o3 = addOrder(c3, input({ name: 'Ткани', readyAt: '2026-12-10' }), '');
    setTaskDue(byTitle(o1, 'Сделать этикетки').id, '2026-12-10');
    setTaskDue(byTitle(o3, 'Сделать этикетки').id, '2026-12-10');

    const host = await render(createElement(TasksScreen));
    expect(cards(host, 'Сегодня')).toEqual([
      { c: 'Первый', rows: ['Сделать этикетки'] },
      { c: 'Второй', rows: ['Сегодня готовность заказа «Игрушки» — получить образцы'] },
      { c: 'Третий', rows: ['Сделать этикетки', 'Сегодня дата готовности заказа «Ткани»'] },
    ]);
    expect(host.textContent).not.toContain('Текстиль');
    expect(cards(host, 'Сегодня').flatMap((g) => g.rows)).toHaveLength(4);
    expect(centerCount(centerData(getState()))).toBe(4);
  });
});

describe('переход из центра задач к задаче внутри заказа (A3-57)', () => {
  it('адрес заказа с выделенной задачей; заказ раскрывает её этап и подсвечивает строку', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    const t = byTitle(o, 'Проверить фотоотчёт');
    setTaskDue(t.id, '2026-12-10');
    let host = await render(createElement(TasksScreen));
    await click(host.querySelector('.center-task'));
    expect(location.hash).toBe(`#/o/${o}?focus=${t.id}`);
    const r = parse(location.hash);
    expect(r).toEqual({ name: 'order', id: o, focus: t.id });

    host = await render(createElement(OrderScreen, { id: o, focus: t.id }));
    await settle();
    const row = host.querySelector(`[data-task-id="${t.id}"]`)!;
    expect(row).not.toBeNull();
    expect(row.classList.contains('is-focus')).toBe(true);
    expect(row.closest('section.stage')?.classList.contains('is-open')).toBe(true);
    // «Назад» сюда — без повторной подсветки
    expect(location.hash).toBe(`#/o/${o}`);
  });

  it('на карточке задачи «контейнер — заказ» ведёт в заказ', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input({ name: 'Посуда' }), '');
    const t = byTitle(o, 'Сделать этикетки');
    const host = await render(createElement(TaskScreen, { id: t.id }));
    await click(buttonByText(host, '123 контейнер — Посуда'));
    expect(location.hash).toBe(`#/o/${o}`);
  });

  it('разбор адреса без выделения', () => {
    expect(parse('#/o/abc')).toEqual({ name: 'order', id: 'abc' });
    expect(parse('#/t/xyz')).toEqual({ name: 'task', id: 'xyz' });
  });
});

describe('смена дня без перезагрузки (A3-54)', () => {
  it('при возвращении в приложение на следующий день «Сегодня» и «Просрочено» пересчитываются', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    setTaskDue(byTitle(o, 'Сделать этикетки').id, '2026-12-11');
    setTaskDue(byTitle(o, 'Внести предоплату').id, '2026-12-10');
    const host = await render(createElement(TasksScreen));
    expect(cards(host, 'Сегодня')[0].rows).toEqual(['Внести предоплату']);
    setNow(2026, 12, 11, 8);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(cards(host, 'Сегодня')[0].rows).toEqual(['Сделать этикетки']);
    expect(cards(host, 'Просрочено')[0].rows).toEqual(['Внести предоплату']);
  });
});
