/**
 * Вкладка «Задачи»: «Список» с разделом «Скоро» (по датам, время, порядок контейнеров, даты готовности)
 * и «Календарь» (точки цвета задач, «+N», выбор дня, просроченные дни, переход по месяцам).
 * Запуск: npx vitest run tests/feat-center.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement } from 'react';
import {
  addContainer, addOrder, getState, setTaskDue, setTaskTime, setTaskColor, setArchived, toggleTask, setOrderStatus, orderTasks,
  containerColor, wipeLocal,
} from '../src/store';
import { colorHex } from '../src/colors';
import { TasksScreen, resetTasksView, centerData, centerCount } from '../src/screens/TasksScreen';
import { render, unmount, click, byTitle, task, setNow, input, buttonByText } from './ui-helpers';

beforeEach(() => {
  wipeLocal();
  resetTasksView();
  vi.useFakeTimers({ toFake: ['Date'] });
  setNow(2026, 11, 30, 9); // понедельник
  location.hash = '';
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

const sectionOf = (host: HTMLElement, title: string) =>
  [...host.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === title);
const rowsOf = (root: Element | undefined | null) => [...(root?.querySelectorAll('.center-task') ?? [])].map((r) => [
  r.querySelector('.center-task-title')?.textContent,
  r.querySelector('.center-task-sub')?.textContent ?? null,
  r.querySelector('.center-time')?.textContent ?? null,
]);
const soon = (host: HTMLElement) => [...(sectionOf(host, 'Скоро')?.querySelectorAll('.day-group') ?? [])].map((g) => ({
  day: g.querySelector('.day-title')?.textContent,
  rows: rowsOf(g),
}));

/** Два контейнера: «123 контейнер» (выше на главной) и «112 контейнер». */
function setup() {
  const c1 = addContainer('1', '123 контейнер');
  const c2 = addContainer('2', '112 контейнер');
  const a = addOrder(c1, input({ name: 'Посуда' }), '');
  const b = addOrder(c2, input({ name: 'Игрушки', novelties: true, readyAt: '2026-12-03' }), '');
  return { c1, c2, a, b };
}

describe('«Список»: раздел «Скоро»', () => {
  it('все будущие задачи по датам; внутри дня — по времени, затем по порядку контейнеров; дата готовности — в конце дня', async () => {
    const { a, b } = setup();
    setTaskDue(byTitle(a, 'Сделать этикетки').id, '2026-12-01');
    setTaskDue(byTitle(b, 'Завести заказ в 1С').id, '2026-12-01');
    setTaskTime(byTitle(b, 'Завести заказ в 1С').id, '09:00');
    setTaskDue(byTitle(b, 'Внести предоплату').id, '2026-12-03');
    setTaskDue(byTitle(a, 'Внести предоплату').id, '2026-12-03');
    setTaskDue(byTitle(a, 'Завести заказ в 1С').id, '2026-12-03');
    setTaskTime(byTitle(a, 'Завести заказ в 1С').id, '15:00');
    setTaskDue(byTitle(a, 'Проверить фотоотчёт').id, '2027-01-04');
    setTaskDue(byTitle(a, 'Согласовать упаковку / логотип / открытку').id, '2026-11-30'); // сегодня — не в «Скоро»
    setTaskDue(byTitle(b, 'Сделать этикетки').id, '2026-11-20'); // просрочена — не в «Скоро»
    const done = byTitle(b, 'Проверить фотоотчёт');
    setTaskDue(done.id, '2026-12-01');
    toggleTask(done.id); // выполненная — не показывается

    const host = await render(createElement(TasksScreen));
    expect([...host.querySelectorAll('section > h2')].map((h) => h.textContent)).toEqual(['Просрочено', 'Сегодня', 'Скоро']);
    expect(soon(host)).toEqual([
      { day: 'Вт, 1 декабря', rows: [['Завести заказ в 1С', '112 контейнер', '09:00'], ['Сделать этикетки', '123 контейнер', null]] },
      { day: 'Чт, 3 декабря', rows: [
        ['Внести предоплату', '123 контейнер', null],
        ['Внести предоплату', '112 контейнер', null],
        ['Завести заказ в 1С', '123 контейнер', '15:00'],
        ['Готовность заказа «Игрушки» — получить образцы', '112 контейнер', null],
      ] },
      { day: 'Пн, 4 января 2027', rows: [['Проверить фотоотчёт', '123 контейнер', null]] },
    ]);
    // Название заказа в строках задач не показываем (ТЗ 13.3) — только в строке даты готовности.
    expect([...sectionOf(host, 'Скоро')!.querySelectorAll('[data-task-id]')].some((r) => r.textContent?.includes('Посуда'))).toBe(false);
    // Значок на вкладке — по-прежнему просроченные и сегодняшние.
    expect(centerCount(centerData(getState()))).toBe(2);
  });

  it('из «Скоро» можно отметить задачу и открыть её в заказе; архивный контейнер и завершённый заказ не показываются', async () => {
    const { c2, a, b } = setup();
    const t = byTitle(a, 'Сделать этикетки');
    setTaskDue(t.id, '2026-12-02');
    setTaskDue(byTitle(b, 'Сделать этикетки').id, '2026-12-02');
    setArchived(c2, true); // готовность «Игрушек» и их задачи пропадают
    const c3 = addContainer('3', 'Третий');
    const finished = addOrder(c3, input({ name: 'Текстиль', readyAt: '2026-12-02' }), '');
    for (const x of orderTasks(getState(), finished)) toggleTask(x.id);
    setOrderStatus(finished, 'done');

    const host = await render(createElement(TasksScreen));
    expect(soon(host)).toEqual([{ day: 'Ср, 2 декабря', rows: [['Сделать этикетки', '123 контейнер', null]] }]);
    await click(sectionOf(host, 'Скоро')!.querySelector('.center-task'), 'строка задачи');
    expect(location.hash).toBe(`#/o/${a}?focus=${t.id}`);
    await click(sectionOf(host, 'Скоро')!.querySelector('[aria-label="Отметить сделанным"]'), 'кнопка «Отметить сделанным»');
    expect(task(t.id).done).toBe(true);
    expect(sectionOf(host, 'Скоро')).toBeUndefined();
    expect(host.textContent).toContain('На сегодня всё');
  });

  it('у каждой строки — точка цвета задачи: по умолчанию цвет контейнера, свой цвет — если задан', async () => {
    const { c1, a } = setup();
    const t1 = byTitle(a, 'Сделать этикетки');
    const t2 = byTitle(a, 'Внести предоплату');
    setTaskDue(t1.id, '2026-12-01');
    setTaskDue(t2.id, '2026-11-30');
    setTaskColor(t2.id, 'purple');
    const host = await render(createElement(TasksScreen));
    const dot = (id: string) => (host.querySelector(`[data-task-id="${id}"] .cdot`) as HTMLElement).style.background;
    const cHex = colorHex(containerColor(getState().containers.find((c) => c.id === c1)!));
    expect(sameColor(dot(t1.id), cHex)).toBe(true);
    expect(sameColor(dot(t2.id), colorHex('purple'))).toBe(true);
  });
});

/** Цвет из style (браузер может вернуть #hex или rgb()) совпадает с #hex. */
function sameColor(css: string, hex: string) {
  const h = hex.replace('#', '').toLowerCase();
  const rgb = `rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`;
  return css.toLowerCase() === `#${h}` || css.replace(/\s+/g, ' ') === rgb;
}

describe('«Календарь»', () => {
  const day = (host: HTMLElement, iso: string) => host.querySelector(`.cal-day[data-date="${iso}"]`) as HTMLElement;
  const dots = (host: HTMLElement, iso: string) => [...day(host, iso).querySelectorAll('.cal-dots i')].map((i) => (i as HTMLElement).style.background);
  const more = (host: HTMLElement, iso: string) => day(host, iso).querySelector('.cal-dots b')?.textContent ?? null;
  const list = (host: HTMLElement) => host.querySelector('.cal-list');

  it('месяц с понедельника; сегодня выделено; точки цвета задач, больше трёх — «+N»; выбор дня показывает его задачи', async () => {
    const { a, b } = setup();
    for (const title of ['Сделать этикетки', 'Внести предоплату', 'Завести заказ в 1С']) setTaskDue(byTitle(a, title).id, '2026-12-03');
    setTaskColor(byTitle(a, 'Внести предоплату').id, 'green');
    setTaskDue(byTitle(b, 'Сделать этикетки').id, '2026-12-03'); // + готовность «Игрушек» в тот же день = 5
    setTaskDue(byTitle(b, 'Внести предоплату').id, '2026-11-30');
    setTaskDue(byTitle(a, 'Проверить фотоотчёт').id, '2026-11-25'); // просрочена

    const host = await render(createElement(TasksScreen));
    await click(buttonByText(host, 'Календарь'), 'вид «Календарь»');
    expect(host.querySelector('.cal-title')?.textContent).toBe('Ноябрь 2026');
    expect([...host.querySelectorAll('.cal-week span')].map((x) => x.textContent)).toEqual(['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']);
    // 1 ноября 2026 — воскресенье: шесть пустых клеток перед ним
    expect(host.querySelector('.cal-grid')!.children[6].getAttribute('data-date')).toBe('2026-11-01');
    expect(day(host, '2026-11-30').className).toContain('is-today');
    expect(day(host, '2026-11-30').getAttribute('aria-pressed')).toBe('true');
    expect(day(host, '2026-11-25').className).toContain('is-over');
    expect(dots(host, '2026-11-25')).toHaveLength(1);
    // выбран сегодняшний день
    expect(list(host)?.querySelector('h2')?.textContent).toBe('Пн, 30 ноября');
    expect(rowsOf(list(host))).toEqual([['Внести предоплату', '112 контейнер', null]]);

    // просроченный день: его задачи с красным кольцом
    await click(day(host, '2026-11-25'), 'день 25 ноября');
    expect(rowsOf(list(host))).toEqual([['Проверить фотоотчёт', '123 контейнер', null]]);
    expect(list(host)?.querySelector('.check')?.classList.contains('is-overdue')).toBe(true);

    // следующий месяц: выбрано 1-е число, кнопка «Сегодня» возвращает назад
    await click(host.querySelector('[aria-label="Следующий месяц"]'), 'следующий месяц');
    expect(host.querySelector('.cal-title')?.textContent).toBe('Декабрь 2026');
    expect(list(host)?.querySelector('h2')?.textContent).toBe('Вт, 1 декабря');
    expect(list(host)?.textContent).toContain('Нет задач');
    const d3 = dots(host, '2026-12-03');
    expect(d3).toHaveLength(3);
    expect(more(host, '2026-12-03')).toBe('+2');
    const blue = colorHex(containerColor(getState().containers[0]));
    expect(sameColor(d3[0], blue)).toBe(true);
    expect(sameColor(d3[1], colorHex('green'))).toBe(true);
    expect(day(host, '2026-12-03').getAttribute('aria-label')).toBe('Чт, 3 декабря, задач: 5');

    await click(day(host, '2026-12-03'), 'день 3 декабря');
    // один контейнер и заказ — в порядке чек-листа
    expect(rowsOf(list(host))).toEqual([
      ['Завести заказ в 1С', '123 контейнер', null],
      ['Внести предоплату', '123 контейнер', null],
      ['Сделать этикетки', '123 контейнер', null],
      ['Сделать этикетки', '112 контейнер', null],
      ['Готовность заказа «Игрушки» — получить образцы', '112 контейнер', null],
    ]);
    // из списка дня тоже можно отметить задачу
    await click(list(host)!.querySelector('[aria-label="Отметить сделанным"]'), 'отметка');
    expect(byTitle(a, 'Завести заказ в 1С').done).toBe(true);
    expect(dots(host, '2026-12-03')).toHaveLength(3);
    expect(more(host, '2026-12-03')).toBe('+1');

    await click(buttonByText(host, 'Сегодня'), 'кнопка «Сегодня»');
    expect(host.querySelector('.cal-title')?.textContent).toBe('Ноябрь 2026');
    expect(list(host)?.querySelector('h2')?.textContent).toBe('Пн, 30 ноября');
  });

  it('вид и выбранный день сохраняются, пока приложение открыто (вернулись из заказа — календарь там же)', async () => {
    const { a } = setup();
    setTaskDue(byTitle(a, 'Сделать этикетки').id, '2026-12-08');
    let host = await render(createElement(TasksScreen));
    await click(buttonByText(host, 'Календарь'), 'вид «Календарь»');
    await click(host.querySelector('[aria-label="Следующий месяц"]'), 'следующий месяц');
    await click(day(host, '2026-12-08'), 'день 8 декабря');
    await unmount();
    host = await render(createElement(TasksScreen));
    expect(host.querySelector('.seg-btn.is-on')?.textContent).toBe('Календарь');
    expect(list(host)?.querySelector('h2')?.textContent).toBe('Вт, 8 декабря');
    expect(rowsOf(list(host))).toEqual([['Сделать этикетки', '123 контейнер', null]]);
    await click(buttonByText(host, 'Список'), 'вид «Список»');
    expect(sectionOf(host, 'Скоро')).toBeDefined();
  });
});
