/**
 * Контейнер: «В архив» только когда все заказы завершены (A1-32, A3-N1, A5-02); сводка транспорта (A1-42);
 * «не найден» вместо падения, когда заказ / задача / контейнер или их родитель удалены (A5-10, A5-N1).
 * Запуск: npx vitest run tests/ui-container.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import {
  addContainer, addOrder, applyRemote, deleteContainer, deleteOrder, getState, orderTasks, setOrderStatus, setTransport,
  toggleTask, wipeLocal, type State,
} from '../src/store';
import { ContainerScreen, transportSummary } from '../src/screens/ContainerScreen';
import { OrderScreen } from '../src/screens/OrderScreen';
import { TaskScreen } from '../src/screens/TaskScreen';
import { TransportScreen } from '../src/screens/TransportScreen';
import { render, unmount, click, mutate, byTitle, input, buttonByText } from './ui-helpers';

beforeEach(() => { wipeLocal(); location.hash = ''; });
afterEach(async () => { await unmount(); vi.useRealTimers(); });

async function menuItems(host: HTMLElement) {
  await click(host.querySelector('[aria-label="Ещё"]'), 'меню');
  const items = [...host.querySelectorAll('.menu-item')].map((x) => x.textContent);
  await click(host.querySelector('[aria-label="Ещё"]'), 'меню');
  return items;
}
function finish(orderId: string) {
  for (const t of orderTasks(getState(), orderId)) if (!t.done) toggleTask(t.id);
  setOrderStatus(orderId, 'done');
}

describe('«В архив» в меню контейнера', () => {
  it('нет, пока есть незавершённый заказ или заказов нет; есть, когда завершены все', async () => {
    const c = addContainer('1', '123 контейнер');
    let host = await render(createElement(ContainerScreen, { id: c }));
    expect(await menuItems(host)).not.toContain('В архив');

    await unmount();
    const a = addOrder(c, input({ name: 'Синий глаз' }), '');
    const b = addOrder(c, input({ name: 'Посуда' }), '');
    host = await render(createElement(ContainerScreen, { id: c }));
    expect(await menuItems(host)).not.toContain('В архив');

    await mutate(() => finish(a));
    expect(await menuItems(host)).not.toContain('В архив');

    await mutate(() => finish(b));
    expect(await menuItems(host)).toContain('В архив');
    expect(await menuItems(host)).toEqual(['Изменить', 'В архив', 'Удалить']);
  });

  it('удалённый заказ не мешает: считаются только заказы в работе и завершённые', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input(), '');
    const b = addOrder(c, input(), '');
    finish(a);
    deleteOrder(b);
    const host = await render(createElement(ContainerScreen, { id: c }));
    expect(await menuItems(host)).toContain('В архив');
  });
});

describe('сводка транспортных данных (A1-42)', () => {
  it('учитывает все пять полей; «Пока не заполнены» — только когда пусто всё', async () => {
    const c = addContainer('1', '123 контейнер');
    expect(transportSummary(getState().containers[0].transport)).toBe('Пока не заполнены');
    setTransport(c, 'freight', { amount: 4500, cur: 'USD' });
    const host = await render(createElement(ContainerScreen, { id: c }));
    expect(host.querySelector('.nav-card')?.textContent).toContain('фрахт 4 500 $');
    expect(host.textContent).not.toContain('Пока не заполнены');
    await mutate(() => {
      setTransport(c, 'etd', '2026-12-20');
      setTransport(c, 'loadDate', '2026-12-18');
      setTransport(c, 'rail', { amount: 450000, cur: 'RUB' });
    });
    const text = host.querySelector('.nav-card')?.textContent ?? '';
    for (const part of ['ETD 20.12.2026', 'загрузка 18.12.2026', 'фрахт 4 500 $', 'ЖД 450 000 ₽']) expect(text).toContain(part);
  });
});

describe('«не найден» вместо падения (A5-10, A5-N1)', () => {
  it('заказ, задача и транспорт контейнера из корзины', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const t = byTitle(o, 'Сделать этикетки').id;
    deleteContainer(c);
    expect((await render(createElement(OrderScreen, { id: o }))).textContent).toContain('Заказ не найден');
    expect((await render(createElement(TaskScreen, { id: t }))).textContent).toContain('Задача не найдена');
    expect((await render(createElement(TransportScreen, { id: c }))).textContent).toContain('Контейнер не найден');
  });

  it('задача удалённого заказа', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    const t = byTitle(o, 'Сделать этикетки').id;
    deleteOrder(o);
    expect((await render(createElement(TaskScreen, { id: t }))).textContent).toContain('Задача не найдена');
  });

  it('родителя нет совсем (удалён навсегда на другом устройстве) — экран открытого заказа и задачи не падают', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const t = byTitle(o, 'Сделать этикетки').id;
    const orderHost = await render(createElement(OrderScreen, { id: o }));
    expect(orderHost.textContent).toContain('Завести заказ в 1С');
    const broken: State = JSON.parse(JSON.stringify(getState()));
    broken.containers = [];
    await mutate(() => applyRemote(broken));
    expect(orderHost.textContent).toContain('Заказ не найден');

    const taskHost = await render(createElement(TaskScreen, { id: t }));
    expect(taskHost.textContent).toContain('Задача не найдена');
    const noOrder: State = JSON.parse(JSON.stringify(getState()));
    noOrder.orders = [];
    await mutate(() => applyRemote(noOrder));
    expect(taskHost.textContent).toContain('Задача не найдена');
    expect(buttonByText(taskHost, 'Сделано')).toBeUndefined();
  });
});
