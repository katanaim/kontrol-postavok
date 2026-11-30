/**
 * Исправления по аудиту: вставка условных задач в существующий заказ (A2-60), возврат завершённого заказа
 * в работу (A2-19, A3-11, A5-26), вопрос про лишние задачи только при смене параметров (A1-58, A2-23),
 * формы не сбрасываются синхронизацией (A1-N3, A2-18) и спрашивают перед потерей ввода (A1-07),
 * комментарии через корзину (A5-21), служебные записи без «Сохранено» (A1-N4, A6-N2), архив не предлагается
 * повторно (A3-45, A5-05).
 *
 * Запуск: npx vitest run tests/store-fixes.spec.ts
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const sheets = vi.hoisted(() => ({ last: null as null | { dirty?: boolean; title: string } }));
vi.mock('../src/ui/kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/kit')>();
  const { createElement: h } = await import('react');
  return {
    ...actual,
    ask: vi.fn(async () => false),
    showToast: vi.fn(),
    // Запоминаем, что форма передаёт в Sheet (dirty), и рисуем настоящий Sheet.
    Sheet: (props: Parameters<typeof actual.Sheet>[0]) => { sheets.last = props; return h(actual.Sheet, props); },
  };
});

import * as kit from '../src/ui/kit';
import {
  addContainer, addOrder, updateOrder, getState, wipeLocal, orderTasks, toggleTask, setOrderStatus, setArchived,
  takeReopenNotice, applyRemote, moveTask, reorderStage, deleteTask, addComment, removeComment, liveComments,
  trashItems, restoreItem, purgeItem, deleteContainer, deleteOrder, markNotified, dailyBackup, setTransport,
  onLocalChange, useSavedAt, isLive, addCustomTask,
  type OrderInput, type Order, type State,
} from '../src/store';
import { toggleWithFlow } from '../src/screens/flows';
import { OrderSheet, ContainerSheet, TaskSheet } from '../src/screens/forms';

const ask = vi.mocked(kit.ask);
const toast = vi.mocked(kit.showToast);

// ---------- Помощники ----------

function input(over: Partial<OrderInput> = {}): OrderInput {
  return { name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null, ...over };
}
function inputOf(o: Order): OrderInput {
  const { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit } = o;
  return { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit };
}
const order = (id: string) => getState().orders.find((o) => o.id === id)!;
const container = (id: string) => getState().containers.find((c) => c.id === id)!;
const tasks = (orderId: string) => orderTasks(getState(), orderId);
const keys = (orderId: string) => tasks(orderId).map((t) => t.key ?? t.title);
const byKey = (orderId: string, key: string) => tasks(orderId).find((t) => t.key === key)!;
const stageKeys = (orderId: string, stage: string) => tasks(orderId).filter((t) => t.stage === stage).map((t) => t.key ?? t.title);
const clone = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function newOrder(flags: Partial<OrderInput> = {}) {
  const c = addContainer('MSCU 123456-7', '123 контейнер');
  return { c, o: addOrder(c, input(flags), '') };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let mounted: { root: Root; host: HTMLElement } | null = null;
async function unmount() {
  if (!mounted) return;
  const m = mounted;
  mounted = null;
  await act(async () => { m.root.unmount(); });
  m.host.remove();
}
async function render(el: ReactElement) {
  await unmount();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(el); });
  mounted = { root, host };
  return host;
}
async function rerender(el: ReactElement) { await act(async () => { mounted!.root.render(el); }); }
async function settle() { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
async function click(el: Element | null | undefined, what = 'элемент') {
  if (!el) throw new Error(`Не найден ${what}`);
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
}
const buttonByText = (root: ParentNode, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
async function setValue(el: Element | null | undefined, value: string, what = 'поле') {
  if (!el) throw new Error(`Не найдено ${what}`);
  const node = el as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
/** «Синхронизация»: все объекты заменяются свежими копиями, как делает applyRemote каждые 20 с. */
async function remoteRefresh(patch?: (s: State) => void) {
  const next = clone(getState());
  patch?.(next);
  await act(async () => { applyRemote(next); });
}

beforeEach(() => {
  wipeLocal();
  takeReopenNotice();
  ask.mockReset();
  ask.mockResolvedValue(false);
  toast.mockReset();
  sheets.last = null;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 1, 12, 0));
});
afterEach(async () => {
  await unmount();
  vi.useRealTimers();
});

// =====================================================================================

describe('Новый порядок шаблона (A2-43/44/46)', () => {
  it('«Подготовка» и место задачи на новинки — по брифу', () => {
    const { o } = newOrder({ novelties: true, chz: true });
    expect(stageKeys(o, 'prep')).toEqual(['pack', 'labels', 'chz_topup', 'chz_emit', 'design', 'samples_ok', 'confirm_ready']);
    expect(stageKeys(o, 'start')).toEqual(['nat_catalog', 'erp', 'prepay']);
    const ship = stageKeys(o, 'ship');
    expect(ship.slice(ship.indexOf('erp_upd'), ship.indexOf('erp_upd') + 3)).toEqual(['erp_upd', 'nov_task', 'balance']);
  });
});

describe('Условные задачи в существующем заказе встают рядом с «якорем» (A2-60)', () => {
  it('«Подтвердить дату» перетащили наверх — пополнение и эмиссия всё равно сразу после «Сделать этикетки»', () => {
    const { o } = newOrder();
    const prep = tasks(o).filter((t) => t.stage === 'prep');
    reorderStage([prep.find((t) => t.key === 'confirm_ready')!.id, ...prep.filter((t) => t.key !== 'confirm_ready').map((t) => t.id)]);
    updateOrder(o, { ...inputOf(order(o)), chz: true }, false);
    expect(stageKeys(o, 'prep')).toEqual(['confirm_ready', 'pack', 'labels', 'chz_topup', 'chz_emit']);
  });

  it('«Сделать этикетки» перенесли в другой этап — задачи ЧЗ идут за ней туда же', () => {
    const { o } = newOrder();
    moveTask(byKey(o, 'labels').id, 'ship');
    updateOrder(o, { ...inputOf(order(o)), chz: true }, false);
    const ship = stageKeys(o, 'ship');
    expect(ship.slice(-3)).toEqual(['labels', 'chz_topup', 'chz_emit']);
    expect(stageKeys(o, 'prep')).toEqual(['pack', 'confirm_ready']);
  });

  it('коносамент и нанесение кодов открывают этап «Документы и доставка», как в новом заказе', () => {
    const { o } = newOrder();
    updateOrder(o, { ...inputOf(order(o)), chz: true }, false);
    const fresh = newOrder({ chz: true }).o;
    expect(stageKeys(o, 'docs')).toEqual(stageKeys(fresh, 'docs'));
    expect(stageKeys(o, 'customs')).toEqual(['gtd', 'circulation']);
    expect(keys(o)).toEqual(keys(fresh));
  });

  it('«Контейнер вышел» перенесли — коносамент идёт сразу за ней', () => {
    const { o } = newOrder();
    moveTask(byKey(o, 'departed').id, 'extra');
    updateOrder(o, { ...inputOf(order(o)), chz: true }, false);
    expect(stageKeys(o, 'extra')).toEqual(['departed', 'bl', 'codes_apply', 'codes_export']);
  });

  it('национальный каталог (первая задача шаблона) встаёт перед «Завести заказ в 1С» там, где она сейчас', () => {
    const { o } = newOrder({ chz: true });
    moveTask(byKey(o, 'erp').id, 'prep');
    updateOrder(o, { ...inputOf(order(o)), novelties: true }, false);
    const prep = stageKeys(o, 'prep');
    expect(prep.indexOf('nat_catalog')).toBe(prep.indexOf('erp') - 1);
    // Новинки: макет и образцы — после эмиссии кодов, задача на новинки — после «Обновила данные в 1С?».
    expect(prep.slice(prep.indexOf('chz_emit'), prep.indexOf('chz_emit') + 3)).toEqual(['chz_emit', 'design', 'samples_ok']);
    const ship = stageKeys(o, 'ship');
    expect(ship[ship.indexOf('erp_upd') + 1]).toBe('nov_task');
  });

  it('одинаковые позиции (после слияния данных) не мешают встать сразу за «якорем»', async () => {
    const { o } = newOrder();
    const labels = byKey(o, 'labels');
    await remoteRefresh((s) => {
      // «Сделать этикетки» и «Подтвердить дату» с одной позицией: на экране этикетки идут первыми (порядок хранения).
      const confirm = s.tasks.find((t) => t.orderId === o && t.key === 'confirm_ready')!;
      s.tasks.find((t) => t.id === labels.id)!.pos = 5;
      confirm.pos = 5;
    });
    const before = stageKeys(o, 'prep');
    updateOrder(o, { ...inputOf(order(o)), chz: true }, false);
    const at = before.indexOf('labels');
    const after = stageKeys(o, 'prep');
    expect(after.slice(at, at + 3)).toEqual(['labels', 'chz_topup', 'chz_emit']);
    expect(after.filter((k) => !['chz_topup', 'chz_emit'].includes(k))).toEqual(before);
  });

  it('задачи уже созданного заказа не переставляются, если параметры не менялись', () => {
    const { o } = newOrder({ novelties: true });
    const snap = clone(tasks(o).map((t) => [t.id, t.stage, t.pos]));
    updateOrder(o, { ...inputOf(order(o)), name: 'Новое имя', amount: 100 }, false);
    expect(tasks(o).map((t) => [t.id, t.stage, t.pos])).toEqual(snap);
  });
});

describe('Возврат завершённого заказа в работу (A2-19, A3-11, A5-26)', () => {
  function finished(flags: Partial<OrderInput> = {}) {
    const r = newOrder(flags);
    for (const t of tasks(r.o)) toggleTask(t.id);
    setOrderStatus(r.o, 'done');
    takeReopenNotice();
    return r;
  }

  it('снятая отметка в завершённом заказе: заказ снова в работе, задача напоминает о себе; toggleTask по-прежнему boolean', () => {
    const { o } = finished();
    const t = byKey(o, 'gtd');
    expect(isLive(getState(), t)).toBe(false);
    expect(toggleTask(t.id)).toBe(false);
    expect(order(o)).toMatchObject({ status: 'active', doneAt: null });
    expect(isLive(getState(), byKey(o, 'gtd'))).toBe(true);
    expect(takeReopenNotice()).toEqual({ orderId: o, containerUnarchived: false });
    expect(takeReopenNotice()).toBeNull(); // читается один раз
  });

  it('контейнер в архиве возвращается из архива; пользователю показывается короткое сообщение', async () => {
    const { c, o } = finished();
    setArchived(c, true);
    await toggleWithFlow(byKey(o, 'gtd').id);
    expect(order(o).status).toBe('active');
    expect(container(c).archived).toBe(false);
    expect(toast).toHaveBeenCalledWith('Контейнер возвращён из архива');
    expect(ask).not.toHaveBeenCalled();
  });

  it('без архива — сообщение «Заказ возвращён в работу»; отметка в активном заказе сообщений не даёт', async () => {
    const { o } = finished();
    await toggleWithFlow(byKey(o, 'gtd').id);
    expect(toast).toHaveBeenCalledWith('Заказ возвращён в работу');
    toast.mockReset();
    await toggleWithFlow(byKey(o, 'erp').id); // заказ уже активен
    expect(toast).not.toHaveBeenCalled();
  });

  it('отметка «сделано» в завершённом заказе его не трогает', () => {
    const { o } = newOrder();
    setOrderStatus(o, 'done');
    toggleTask(byKey(o, 'erp').id);
    expect(order(o).status).toBe('done');
    expect(takeReopenNotice()).toBeNull();
  });

  it('включили «Честный знак» в завершённом заказе — новые задачи появились, заказ снова в работе', () => {
    const { c, o } = finished();
    setArchived(c, true);
    updateOrder(o, { ...inputOf(order(o)), chz: true }, false);
    expect(order(o)).toMatchObject({ status: 'active', doneAt: null });
    expect(container(c).archived).toBe(false);
    expect(takeReopenNotice()).toEqual({ orderId: o, containerUnarchived: true });
    expect(tasks(o).filter((t) => !t.done).every((t) => isLive(getState(), t))).toBe(true);
  });

  it('правка завершённого заказа без новых задач (имя, суммы) оставляет его завершённым', () => {
    const { o } = finished();
    updateOrder(o, { ...inputOf(order(o)), name: 'Другое', amount: 5 }, false);
    expect(order(o).status).toBe('done');
    expect(takeReopenNotice()).toBeNull();
  });

  it('вернулись только выполненные ранее задачи — заказ остаётся завершённым', () => {
    const { o } = finished({ novelties: true });
    setOrderStatus(o, 'active');
    updateOrder(o, { ...inputOf(order(o)), novelties: false }, true); // выполненные задачи новинок — в корзину
    setOrderStatus(o, 'done');
    takeReopenNotice();
    updateOrder(o, { ...inputOf(order(o)), novelties: true }, false); // вернулись те же, выполненные
    expect(tasks(o).every((t) => t.done)).toBe(true);
    expect(order(o).status).toBe('done');
    expect(takeReopenNotice()).toBeNull();
  });

  it('форма заказа: включение параметра в завершённом заказе показывает «Заказ возвращён в работу»', async () => {
    const { c, o } = finished();
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    await click(host.querySelector('[aria-label="Есть новинки"]'), 'переключатель «Есть новинки»');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(order(o).status).toBe('active');
    expect(toast).toHaveBeenCalledWith('Заказ возвращён в работу');
  });
});

describe('Архив после завершения заказа (A3-45, A5-05)', () => {
  it('контейнер уже в архиве — второй вопрос об архивации не задаётся', async () => {
    const { c, o } = newOrder();
    setArchived(c, true);
    const list = tasks(o);
    for (const t of list.slice(0, -1)) toggleTask(t.id);
    ask.mockResolvedValueOnce(true);
    await toggleWithFlow(list[list.length - 1].id);
    expect(order(o).status).toBe('done');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].title).toBe('Все задачи выполнены. Завершить заказ?');
  });
});

describe('Форма заказа: вопрос про лишние задачи (A1-58, A2-23)', () => {
  it('после «Оставить» обычная правка (имя, сумма) больше не спрашивает', async () => {
    const { c, o } = newOrder({ chz: true, atk: false });
    let host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    await click(host.querySelector('[aria-label="Будем делать АТК"]'), 'переключатель АТК');
    ask.mockResolvedValueOnce(false); // «Оставить»
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0].title).toBe('Убрать задачи из чек-листа?');
    expect(order(o).atk).toBe(true);
    expect(keys(o)).toContain('codes_export');

    host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    await setValue(host.querySelector('input.input'), 'Игрушки NEW', 'название');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(ask).toHaveBeenCalledTimes(1); // второго вопроса нет
    expect(order(o).name).toBe('Игрушки NEW');
    expect(keys(o)).toContain('codes_export');
  });

  it('АТК без «Честного знака» — не изменение параметров, вопроса нет', async () => {
    const { c, o } = newOrder({ novelties: true });
    updateOrder(o, { ...inputOf(order(o)), novelties: false }, false); // задачи новинок оставлены
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    await setValue(host.querySelectorAll('input[type="date"]')[0], '2026-12-02', 'дата размещения');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(ask).not.toHaveBeenCalled();
    expect(order(o).placedAt).toBe('2026-12-02');
  });

  it('окно закрыли мимо кнопок — остаёмся в форме, ничего не сохраняется', async () => {
    const { c, o } = newOrder({ novelties: true });
    const onClose = vi.fn();
    const host = await render(createElement(OrderSheet, { open: true, onClose, containerId: c, edit: order(o) }));
    await click(host.querySelector('[aria-label="Есть новинки"]'), 'переключатель «Есть новинки»');
    ask.mockResolvedValueOnce(null);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(onClose).not.toHaveBeenCalled();
    expect(order(o).novelties).toBe(true);
    expect(host.querySelector('[aria-label="Есть новинки"]')?.getAttribute('aria-checked')).toBe('false');
  });
});

describe('Формы не сбрасываются синхронизацией (A1-N3, A2-18) и не теряют ввод (A1-07)', () => {
  it('переименование контейнера: приход данных с сервера не стирает набранное', async () => {
    const c = addContainer('MSCU 1', '123 контейнер');
    const host = await render(createElement(ContainerSheet, { open: true, onClose: () => {}, edit: container(c) }));
    const [num, name] = host.querySelectorAll('input.input');
    await setValue(name, 'Ноябрьский контейнер');
    await remoteRefresh();
    await rerender(createElement(ContainerSheet, { open: true, onClose: () => {}, edit: container(c) }));
    expect((host.querySelectorAll('input.input')[1] as HTMLInputElement).value).toBe('Ноябрьский контейнер');
    expect((num as HTMLInputElement).value).toBe('MSCU 1');
    expect(sheets.last?.dirty).toBe(true);
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(container(c).name).toBe('Ноябрьский контейнер');
  });

  it('правка заказа: ввод переживает синхронизацию, а правка другого устройства в другом поле не затирается', async () => {
    const { c, o } = newOrder();
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    await setValue(host.querySelector('input.input'), 'Игрушки NEW', 'название');
    await click(host.querySelector('[aria-label="Есть новинки"]'), 'переключатель');
    await remoteRefresh((s) => { s.orders.find((x) => x.id === o)!.amount = 777; });
    await rerender(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    expect((host.querySelector('input.input') as HTMLInputElement).value).toBe('Игрушки NEW');
    expect(host.querySelector('[aria-label="Есть новинки"]')?.getAttribute('aria-checked')).toBe('true');
    await click(buttonByText(host, 'Готово'), 'кнопка «Готово»');
    expect(order(o)).toMatchObject({ name: 'Игрушки NEW', novelties: true, amount: 777 });
  });

  it('dirty: форма без изменений — false; любое изменение (в т.ч. набранная, но не подтверждённая сумма) — true', async () => {
    const { c, o } = newOrder({ amount: 100 });
    const host = await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c, edit: order(o) }));
    expect(sheets.last?.dirty).toBe(false);
    const money = host.querySelector('input.num')!;
    await setValue(money, '150');
    expect(sheets.last?.dirty).toBe(true);
    await setValue(money, '100'); // вернули как было
    expect(sheets.last?.dirty).toBe(false);
    await click(host.querySelector('[aria-label="Были скидки"]'), 'переключатель');
    expect(sheets.last?.dirty).toBe(true);
    await click(host.querySelector('[aria-label="Были скидки"]'), 'переключатель');
    expect(sheets.last?.dirty).toBe(false);

    await render(createElement(OrderSheet, { open: true, onClose: () => {}, containerId: c }));
    expect(sheets.last?.dirty).toBe(false);
    await setValue(document.querySelector('textarea'), 'заметка');
    expect(sheets.last?.dirty).toBe(true);
  });

  it('новая задача и новый контейнер: dirty только после ввода; «Отмена» с вводом спрашивает', async () => {
    const { o } = newOrder();
    const onClose = vi.fn();
    const host = await render(createElement('div', null,
      createElement(TaskSheet, { open: true, onClose, orderId: o }),
      createElement(kit.DialogHost)));
    expect(sheets.last?.dirty).toBe(false);
    await setValue(host.querySelector('input.input'), 'Позвонить');
    expect(sheets.last?.dirty).toBe(true);
    await click(buttonByText(host, 'Отмена'), 'кнопка «Отмена»');
    expect(host.querySelector('.dialog')?.textContent).toContain('Не сохранять изменения?');
    await click(buttonByText(host.querySelector('.dialog')!, 'Вернуться'), 'кнопка «Вернуться»');
    expect(onClose).not.toHaveBeenCalled();

    await render(createElement(ContainerSheet, { open: true, onClose: () => {} }));
    expect(sheets.last?.dirty).toBe(false);
  });
});

describe('Комментарии через корзину (A5-21)', () => {
  it('удалённый комментарий — в корзине с началом текста и местом; восстанавливается и удаляется навсегда', () => {
    const { c, o } = newOrder();
    const t = byKey(o, 'labels');
    const long = 'Очень длинный комментарий про этикетки, который не помещается в одну строку корзины целиком';
    addComment('task', t.id, long);
    addComment('order', o, 'про заказ');
    addComment('container', c, 'про контейнер');
    const [cmTask] = liveComments(getState(), 'task', t.id);
    vi.setSystemTime(new Date(2026, 11, 2, 9, 0));
    removeComment(cmTask.id);
    expect(liveComments(getState(), 'task', t.id)).toEqual([]);
    expect(getState().comments.find((x) => x.id === cmTask.id)?.text).toBe(long); // не стёрт
    const [item] = trashItems(getState());
    expect(item).toMatchObject({ type: 'comment', id: cmTask.id, sub: 'Комментарий · 123 контейнер — Сделать этикетки', at: Date.now() });
    expect(item.title.length).toBeLessThanOrEqual(60);
    expect(item.title.endsWith('…')).toBe(true);
    expect(long.startsWith(item.title.slice(0, -1))).toBe(true);

    restoreItem(item);
    expect(liveComments(getState(), 'task', t.id).map((x) => x.text)).toEqual([long]);
    expect(trashItems(getState())).toEqual([]);

    const cmOrder = liveComments(getState(), 'order', o)[0];
    const cmCont = liveComments(getState(), 'container', c)[0];
    removeComment(cmOrder.id);
    removeComment(cmCont.id);
    expect(trashItems(getState()).map((i) => i.sub).sort()).toEqual(['Комментарий · 123 контейнер', 'Комментарий · 123 контейнер — Посуда']);
    purgeItem(trashItems(getState()).find((i) => i.id === cmOrder.id)!);
    expect(getState().comments.some((x) => x.id === cmOrder.id)).toBe(false);
    expect(trashItems(getState()).map((i) => i.id)).toEqual([cmCont.id]);
  });

  it('комментарий удалённого объекта в корзине отдельно не показывается; после восстановления объекта — показывается', () => {
    const { c, o } = newOrder();
    addComment('order', o, 'про заказ');
    removeComment(liveComments(getState(), 'order', o)[0].id);
    deleteContainer(c);
    expect(trashItems(getState()).map((i) => i.type)).toEqual(['container']);
    restoreItem(trashItems(getState())[0]);
    expect(trashItems(getState()).map((i) => i.type)).toEqual(['comment']);
  });

  it('окончательное удаление заказа, задачи или контейнера убирает и их комментарии, в том числе удалённые', () => {
    const { c, o } = newOrder();
    const x = addCustomTask(o, 'Своя', 'extra', null, 'коммент своей');
    addComment('order', o, 'про заказ');
    addComment('order', o, 'удалённый');
    removeComment(getState().comments.find((cm) => cm.text === 'удалённый')!.id);
    deleteTask(x);
    purgeItem(trashItems(getState()).find((i) => i.type === 'task')!);
    expect(getState().comments.map((cm) => cm.text).sort()).toEqual(['про заказ', 'удалённый']);
    deleteOrder(o);
    purgeItem(trashItems(getState()).find((i) => i.type === 'order')!);
    expect(getState().comments).toEqual([]);

    const o2 = addOrder(c, input(), 'заметка');
    addComment('container', c, 'про контейнер');
    removeComment(liveComments(getState(), 'order', o2)[0].id);
    deleteContainer(c);
    purgeItem(trashItems(getState())[0]);
    expect(getState().comments).toEqual([]);
  });
});

describe('Служебные записи без «Сохранено» (A1-N4, A6-N2)', () => {
  function probeSavedAt() {
    let value = 0;
    function Probe() { value = useSavedAt(); return null; }
    return { el: createElement(Probe), get: () => value };
  }

  it('напоминание и ежедневная копия сохраняются и уходят на сервер, но «Сохранено» не показывают', async () => {
    const { o } = newOrder();
    const probe = probeSavedAt();
    await render(probe.el);
    const before = probe.get();
    expect(before).toBeGreaterThan(0); // обычное действие отметилось
    const changes = vi.fn();
    const off = onLocalChange(changes);

    vi.setSystemTime(new Date(2026, 11, 1, 12, 5));
    await act(async () => { markNotified(`task:${byKey(o, 'erp').id}`); });
    await act(async () => { dailyBackup(); });
    expect(probe.get()).toBe(before);
    expect(changes).toHaveBeenCalledTimes(2);
    const saved = JSON.parse(localStorage.getItem('kontrol-postavok:v1')!) as State;
    expect(saved.notified[`task:${byKey(o, 'erp').id}`]).toBe('2026-12-01');
    expect(saved.lastBackup).toBe('2026-12-01');

    // Обычное изменение по-прежнему показывает «Сохранено».
    await act(async () => { toggleTask(byKey(o, 'erp').id); });
    expect(probe.get()).toBeGreaterThan(before);
    off();
  });

  it('действие без изменений не сохраняет и не отмечает изменение', async () => {
    const { c, o } = newOrder();
    setTransport(c, 'eta', '2026-12-20');
    markNotified('x');
    const probe = probeSavedAt();
    await render(probe.el);
    const before = probe.get();
    const changes = vi.fn();
    const off = onLocalChange(changes);
    const setItem = vi.spyOn(localStorage, 'setItem');
    const stateBefore = getState();

    vi.setSystemTime(new Date(2026, 11, 1, 12, 5));
    await act(async () => {
      setTransport(c, 'eta', '2026-12-20'); // то же значение
      markNotified('x'); // уже отмечено сегодня
      dailyBackup(); dailyBackup(); // вторая — уже есть
    });
    const writes = setItem.mock.calls.filter(([k]) => k === 'kontrol-postavok:v1').length;
    expect(writes).toBe(1); // только отметка первой ежедневной копии
    expect(changes).toHaveBeenCalledTimes(1);
    expect(probe.get()).toBe(before);
    expect(getState().containers).toBe(stateBefore.containers);
    setItem.mockRestore();
    off();
    void o;
  });
});
