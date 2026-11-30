/**
 * Главная: сводка «Готовность / ETD / ETA / Загрузка» на карточке контейнера.
 * Карточка задачи: название можно менять у любой задачи, «Описание» (task.note) — только у этой задачи.
 * Запуск: npx vitest run tests/feat-home-tasks.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement, act } from 'react';
import {
  addContainer, addOrder, deleteOrder, getState, setTransport, setTaskDue, setTaskNote, updateOrder, wipeLocal,
  type Order, type OrderInput,
} from '../src/store';
import { TEMPLATE } from '../src/template';
import { Home } from '../src/screens/Home';
import { TaskScreen } from '../src/screens/TaskScreen';
import { OrderScreen } from '../src/screens/OrderScreen';
import { render, unmount, setValue, blur, byTitle, task, setNow, input } from './ui-helpers';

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

const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const order = (id: string) => getState().orders.find((o) => o.id === id)!;
function inputOf(o: Order): OrderInput {
  const { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit } = o;
  return { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit };
}

describe('главная: сводка на карточке контейнера', () => {
  const facts = (host: HTMLElement) => [...host.querySelectorAll('.container-card')].map((card) =>
    [...card.querySelectorAll('.container-facts > div')].map((d) => `${d.querySelector('dt')?.textContent} ${d.querySelector('dd')?.textContent}`));

  it('всегда четыре значения, даже когда ничего не заполнено; даты — полностью; старой строки «ETD · ETA» нет', async () => {
    addContainer('1', 'Пустой');
    const c = addContainer('2', 'С датами');
    addOrder(c, input({ readyAt: '2026-11-28' }), '');
    setTransport(c, 'etd', '2026-12-01');
    setTransport(c, 'eta', '2026-12-09');
    setTransport(c, 'loadDate', '2026-11-25');
    const host = await render(createElement(Home));
    expect(facts(host)).toEqual([
      ['Готовность —', 'ETD —', 'ETA —', 'Загрузка —'],
      ['Готовность 28.11.2026', 'ETD 01.12.2026', 'ETA 09.12.2026', 'Загрузка 25.11.2026'],
    ]);
    expect(host.querySelector('.container-dates')).toBeNull();
    expect(host.querySelectorAll('.container-facts dd.is-empty')).toHaveLength(4); // пустые — приглушённо
  });

  it('«Готовность»: один заказ — его дата; несколько — самая поздняя из указанных; удалённые заказы не считаются', async () => {
    const one = addContainer('1', 'Один заказ');
    addOrder(one, input({ name: 'А' }), '');
    const many = addContainer('2', 'Несколько');
    addOrder(many, input({ name: 'Б', readyAt: '2026-12-10' }), '');
    addOrder(many, input({ name: 'В' }), '');
    const late = addOrder(many, input({ name: 'Г', readyAt: '2026-12-20' }), '');
    addOrder(many, input({ name: 'Д', readyAt: '2026-12-05' }), '');
    const host = await render(createElement(Home));
    const ready = () => facts(host).map((f) => f[0]);
    expect(ready()).toEqual(['Готовность —', 'Готовность 20.12.2026']);
    await act(async () => { deleteOrder(late); });
    expect(ready()).toEqual(['Готовность —', 'Готовность 10.12.2026']);
  });
});

describe('карточка задачи: название и описание', () => {
  it('название меняется у любой задачи (не только своей) — само, после паузы; другие заказы и шаблон не меняются', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Посуда' }), '');
    const b = addOrder(c, input({ name: 'Игрушки' }), '');
    const t = byTitle(a, 'Сделать этикетки');
    const host = await render(createElement(TaskScreen, { id: t.id }));
    expect(host.querySelector('h2.task-heading')).toBeNull();
    const area = host.querySelector('textarea.task-title-input') as HTMLTextAreaElement;
    expect(area.value).toBe('Сделать этикетки');
    await setValue(area, 'Сделать этикетки и стикеры ');
    await sleep(700);
    expect(task(t.id).title).toBe('Сделать этикетки и стикеры');
    expect(area.value).toBe('Сделать этикетки и стикеры '); // пробел в конце не съеден

    // пустое название не сохраняется: при уходе с поля возвращается прежнее
    await setValue(area, '   ');
    await blur(area);
    expect(task(t.id).title).toBe('Сделать этикетки и стикеры');
    expect(area.value).toBe('Сделать этикетки и стикеры');

    await unmount();
    expect(byTitle(b, 'Сделать этикетки').kind).toBe('standard');
    expect(TEMPLATE.find((x) => x.key === 'labels')?.title).toBe('Сделать этикетки');
    const fresh = addOrder(c, input({ name: 'Новый' }), '');
    expect(byTitle(fresh, 'Сделать этикетки')).toBeDefined();
  });

  it('«Описание»: заполнено подсказкой шаблона, пустое — «Добавить описание»; сохраняется само (пауза, уход с поля, закрытие экрана)', async () => {
    const c = addContainer('1', '123 контейнер');
    const a = addOrder(c, input({ name: 'Посуда' }), '');
    const b = addOrder(c, input({ name: 'Игрушки' }), '');
    const book = byTitle(a, 'Забукировать судно');
    let host = await render(createElement(TaskScreen, { id: book.id }));
    const desc = () => host.querySelector('textarea[aria-label="Описание"]') as HTMLTextAreaElement;
    expect(desc().value).toBe('После букинга заполните транспортные данные.');

    await setValue(desc(), 'После букинга заполните транспортные данные.\nСудно — через агента.');
    await sleep(700);
    expect(task(book.id).note).toBe('После букинга заполните транспортные данные.\nСудно — через агента.');
    expect(task(book.id).noteEdited).toBe(true);
    expect(byTitle(b, 'Забукировать судно').note).toBe('После букинга заполните транспортные данные.'); // другой заказ — как был

    await setValue(desc(), 'Только через агента');
    await blur(desc());
    expect(task(book.id).note).toBe('Только через агента');

    const erp = byTitle(a, 'Завести заказ в 1С');
    host = await render(createElement(TaskScreen, { id: erp.id }));
    expect(desc().value).toBe('');
    expect(desc().placeholder).toBe('Добавить описание');
    await setValue(desc(), 'Номер заказа в 1С — как у поставщика');
    await unmount(); // ушли с экрана, не дождавшись паузы
    expect(task(erp.id).note).toBe('Номер заказа в 1С — как у поставщика');
  });

  it('чек-лист показывает изменённое описание «Сделала пакет документов?»; правка заказа его не затирает, неизменённые подсказки обновляются', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input({ chz: true }), '');
    const docs = byTitle(o, 'Сделала пакет документов? УНК точно добавила?');
    const circulation = byTitle(o, 'Ввод в оборот');
    expect(docs.note).toBe('Приложить список кодов для таможни.');
    setTaskDue(docs.id, '2026-11-20'); // просрочена — этап раскрыт
    setTaskNote(docs.id, 'Приложить список кодов и письмо поставщика.');

    const host = await render(createElement(OrderScreen, { id: o }));
    expect(host.querySelector(`[data-task-id="${docs.id}"] .task-note`)?.textContent).toBe('Приложить список кодов и письмо поставщика.');

    await act(async () => { updateOrder(o, { ...inputOf(order(o)), atk: true }, false); });
    expect(task(docs.id).note).toBe('Приложить список кодов и письмо поставщика.');
    expect(task(circulation.id).note).toBe('Через АТК, затем расформировать АТК.'); // не меняли — подсказка по параметрам
    expect(host.querySelector(`[data-task-id="${docs.id}"] .task-note`)?.textContent).toBe('Приложить список кодов и письмо поставщика.');
  });
});
