/**
 * Цвета контейнеров и задач, время напоминания, сумма и дата оплаты баланса — в интерфейсе.
 * Запуск: npx vitest run tests/feat-fields.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import {
  addContainer, addOrder, applyRemote, getState, setTaskDue, setTaskTime, setTaskColor, toggleTask, containerColor, markNotified,
  orderTasks, wipeLocal, type State,
} from '../src/store';
import { colorHex, DEFAULT_REMIND_TIME } from '../src/colors';
import { fmtMoney } from '../src/dates';
import { Home } from '../src/screens/Home';
import { ContainerSheet, OrderSheet } from '../src/screens/forms';
import { TaskScreen } from '../src/screens/TaskScreen';
import { OrderScreen } from '../src/screens/OrderScreen';
import { render, unmount, click, setValue, blur, mutate, byTitle, task, setNow, input, buttonByText } from './ui-helpers';

beforeEach(() => {
  wipeLocal();
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow(2026, 12, 1, 9);
  location.hash = '';
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

const container = (id: string) => getState().containers.find((c) => c.id === id)!;
const order = (id: string) => getState().orders.find((o) => o.id === id)!;
const pressed = (root: ParentNode) => [...root.querySelectorAll('.color-picker [aria-pressed="true"]')].map((b) => b.getAttribute('aria-label') ?? b.textContent);
const swatch = (root: ParentNode, label: string) => root.querySelector(`.swatch[aria-label="${label}"]`);
const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

describe('цвет контейнера', () => {
  it('новый контейнер: заранее выбран свободный цвет; выбранный сохраняется, значок на главной — этого цвета', async () => {
    addContainer('1', 'Первый'); // занял «Синий»
    const host = await render(createElement(ContainerSheet, { open: true, onClose: () => {} }));
    expect(pressed(host)).toEqual(['Оранжевый']); // красный автоматически не выбирается — им помечены просрочки
    await setValue(host.querySelector('input[placeholder*="MSCU"]'), 'MSCU 1');
    await setValue(host.querySelector('input[placeholder*="123 контейнер"]'), 'Второй');
    await click(swatch(host, 'Зелёный'), 'кружок «Зелёный»');
    expect(pressed(host)).toEqual(['Зелёный']);
    await click(buttonByText(host, 'Создать'), 'кнопка «Создать»');
    const c = getState().containers.find((x) => x.name === 'Второй')!;
    expect(c.color).toBe('green');

    const home = await render(createElement(Home));
    const icons = [...home.querySelectorAll('.container-icon')].map((i) => i.getAttribute('stroke'));
    expect(icons).toEqual([colorHex('blue'), colorHex('green')]);
  });

  it('старый контейнер без цвета: в форме — цвет по умолчанию; без изменения цвет не записывается, выбранный — сохраняется', async () => {
    const id = addContainer('1', 'Старый');
    const legacy: State = clone(getState());
    delete legacy.containers[0].color;
    applyRemote(legacy);
    const fallback = containerColor(container(id));
    const label = { blue: 'Синий', red: 'Красный', orange: 'Оранжевый', yellow: 'Жёлтый', green: 'Зелёный', teal: 'Бирюзовый', purple: 'Фиолетовый', pink: 'Розовый', brown: 'Коричневый', graphite: 'Графит' }[fallback];

    let host = await render(createElement(ContainerSheet, { open: true, onClose: () => {}, edit: container(id) }));
    expect(pressed(host)).toEqual([label]);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect('color' in container(id)).toBe(false);

    host = await render(createElement(ContainerSheet, { open: true, onClose: () => {}, edit: container(id) }));
    const other = fallback === 'pink' ? 'Графит' : 'Розовый';
    await click(swatch(host, other), `кружок «${other}»`);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(container(id).color).toBe(other === 'Графит' ? 'graphite' : 'pink');
  });
});

describe('цвет задачи', () => {
  it('по умолчанию «Как у контейнера»; можно выбрать свой и вернуть цвет контейнера', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    const t = byTitle(o, 'Сделать этикетки');
    const host = await render(createElement(TaskScreen, { id: t.id }));
    expect(pressed(host)).toEqual(['Как у контейнера']);
    await click(swatch(host, 'Фиолетовый'), 'кружок «Фиолетовый»');
    expect(task(t.id).color).toBe('purple');
    expect(pressed(host)).toEqual(['Фиолетовый']);
    await click(host.querySelector('.color-inherit'), '«Как у контейнера»');
    expect(task(t.id).color).toBeNull();
    expect(pressed(host)).toEqual(['Как у контейнера']);
  });

  it('чек-лист: кольцо — цвет задачи (свой или контейнера); просроченная — красная, выполненная — зелёная', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input(), '');
    const [erp, prepay] = orderTasks(getState(), o);
    setTaskColor(prepay.id, 'orange');
    const labels = byTitle(o, 'Сделать этикетки');
    setTaskDue(labels.id, '2026-11-20'); // просрочена — этап раскрыт
    const pack = byTitle(o, 'Согласовать упаковку / логотип / открытку');
    toggleTask(pack.id);
    const host = await render(createElement(OrderScreen, { id: o }));
    const check = (id: string) => host.querySelector(`[data-task-id="${id}"] .check`) as HTMLElement;
    expect(check(erp.id).style.getPropertyValue('--ring')).toBe(colorHex(containerColor(container(c))));
    expect(check(prepay.id).style.getPropertyValue('--ring')).toBe(colorHex('orange'));
    expect(check(labels.id).classList.contains('is-overdue')).toBe(true); // CSS: красное кольцо поверх цвета
    expect(check(pack.id).classList.contains('is-done')).toBe(true);
  });
});

describe('время напоминания', () => {
  it('строка «Время» — только когда есть срок; пусто — серое «11:00»; ввод и очистка сохраняются', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    const t = byTitle(o, 'Сделать этикетки');
    const host = await render(createElement(TaskScreen, { id: t.id }));
    expect(host.querySelector('input[type="time"]')).toBeNull();

    await mutate(() => setTaskDue(t.id, '2026-12-05'));
    const value = () => host.querySelector('.time-value')!;
    expect(value().textContent).toBe(DEFAULT_REMIND_TIME);
    expect(value().classList.contains('muted')).toBe(true);
    expect(host.querySelector('[aria-label="Очистить время"]')).toBeNull();

    await mutate(() => markNotified(`task:${t.id}`));
    await setValue(host.querySelector('input[type="time"]'), '09:30');
    expect(task(t.id).time).toBe('09:30');
    expect(getState().notified[`task:${t.id}`]).toBe(''); // напомнит в новое время
    expect(value().textContent).toBe('09:30');
    expect(value().classList.contains('muted')).toBe(false);

    await click(host.querySelector('[aria-label="Очистить время"]'), 'кнопка «Очистить время»');
    expect(task(t.id).time).toBeNull();
    expect(value().textContent).toBe('11:00');
  });

  it('своё время — в строке чек-листа: «До 05.12.2026 · 09:30», «Сегодня · 08:15»', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    const erp = byTitle(o, 'Завести заказ в 1С');
    const prepay = byTitle(o, 'Внести предоплату');
    setTaskDue(erp.id, '2026-12-05');
    setTaskTime(erp.id, '09:30');
    setTaskDue(prepay.id, '2026-12-01');
    setTaskTime(prepay.id, '08:15');
    const host = await render(createElement(OrderScreen, { id: o }));
    const sub = (id: string) => host.querySelector(`[data-task-id="${id}"] .task-sub`)?.textContent;
    expect(sub(erp.id)).toBe('До 05.12.2026 · 09:30');
    expect(sub(prepay.id)).toBe('Сегодня · 08:15');
  });
});

describe('баланс', () => {
  it('форма заказа: подсказка «Суммы баланса» = сумма − аванс − депозит; сумма и дата оплаты сохраняются, дата = срок задачи', async () => {
    const c = addContainer('1', '123 контейнер');
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c }));
    await setValue(host.querySelector('input[placeholder="Например, Игрушки"]'), 'Посуда');
    const money = () => host.querySelectorAll('input.num') as NodeListOf<HTMLInputElement>;
    expect(money()).toHaveLength(4);
    expect(money()[3].placeholder).toBe('0');
    for (const [i, v] of (['500 000', '100 000', '20 000'] as const).entries()) { await setValue(money()[i], v); await blur(money()[i]); }
    expect(money()[3].placeholder).toBe(fmtMoney(380000));

    await setValue(money()[3], '400 000');
    await blur(money()[3]);
    const dates = host.querySelectorAll('input[type="date"]');
    expect(dates).toHaveLength(3);
    await setValue(dates[2], '2026-12-10');
    expect(host.textContent).toContain('Дата оплаты баланса');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');

    const o = getState().orders[0];
    expect(o).toMatchObject({ amount: 500000, advance: 100000, deposit: 20000, balance: 400000, balanceDate: '2026-12-10' });
    expect(byTitle(o.id, 'Оплатили ли баланс?').due).toBe('2026-12-10');
  });

  it('чек-лист: «Баланс 400 000 · до 10.12.2026»; в параметрах заказа — сумма и дата оплаты', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input({ amount: 500000, balance: 400000, balanceDate: '2026-12-10' }), '');
    const bal = byTitle(o, 'Оплатили ли баланс?');
    const host = await render(createElement(OrderScreen, { id: o, focus: bal.id })); // этап задачи раскрыт
    const sub = () => host.querySelector(`[data-task-id="${bal.id}"] .task-sub`)?.textContent;
    expect(sub()).toBe(`Баланс ${fmtMoney(400000)} · до 10.12.2026`);
    const params = Object.fromEntries([...host.querySelectorAll('.params div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]));
    expect(params['Баланс']).toBe(fmtMoney(400000));
    expect(params['Оплата баланса']).toBe('10.12.2026');

    // без даты — только сумма; срок на карточке задачи меняет и дату в заказе
    await mutate(() => setTaskDue(bal.id, null));
    expect(sub()).toBe(`Баланс ${fmtMoney(400000)}`);
    await mutate(() => setTaskDue(bal.id, '2026-11-25'));
    expect(sub()).toBe(`Баланс ${fmtMoney(400000)} · просрочено · до 25.11.2026`);
    expect(order(o).balanceDate).toBe('2026-11-25');
  });

  it('старый заказ без полей баланса: в форме — срок задачи; сохранение без изменений ничего не дописывает', async () => {
    const c = addContainer('1', '123 контейнер');
    const o = addOrder(c, input({ name: 'Посуда' }), '');
    const bal = byTitle(o, 'Оплатили ли баланс?');
    setTaskDue(bal.id, '2026-12-12');
    const legacy: State = clone(getState());
    const lo = legacy.orders[0] as Record<string, unknown>;
    delete lo.balance; delete lo.balanceDate;
    applyRemote(legacy);
    markNotified(`task:${bal.id}`);

    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    expect((host.querySelectorAll('input[type="date"]')[2] as HTMLInputElement).value).toBe('2026-12-12');
    await setValue(host.querySelector('input[placeholder="Например, Игрушки"]'), 'Посуда NEW');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(order(o).name).toBe('Посуда NEW');
    expect('balance' in order(o)).toBe(false);
    expect('balanceDate' in order(o)).toBe(false);
    expect(getState().notified[`task:${bal.id}`]).not.toBe(''); // напоминание не сброшено
  });
});
