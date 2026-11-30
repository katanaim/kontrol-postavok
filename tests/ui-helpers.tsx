// Общие помощники для tests/ui-*.spec.tsx: отрисовка экранов в happy-dom и заготовки данных.
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { addContainer, addOrder, getState, orderTasks, type OrderInput, type Task } from '../src/store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | null = null;
export async function unmount() {
  if (!mounted) return;
  const m = mounted;
  mounted = null;
  await act(async () => { m.root.unmount(); });
  m.host.remove();
}
export async function render(el: ReactElement) {
  await unmount();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(el); });
  mounted = { root, host };
  return host;
}
export async function settle() { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); }
export async function click(el: Element | null | undefined, what = 'элемент') {
  if (!el) throw new Error(`Не найден ${what}`);
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
}
export async function key(el: Element | null | undefined, k: string) {
  if (!el) throw new Error('Не найден элемент');
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })); });
  await settle();
}
export async function mutate(fn: () => void) { await act(async () => { fn(); }); }
export async function setValue(el: Element | null | undefined, value: string) {
  if (!el) throw new Error('Не найдено поле');
  const node = el as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
export async function blur(el: Element | null | undefined) {
  if (!el) throw new Error('Не найдено поле');
  await act(async () => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
}
export const buttonByText = (root: ParentNode, text: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

export const setNow = (y: number, m: number, d: number, h = 12, mi = 0) => vi.setSystemTime(new Date(y, m - 1, d, h, mi, 0));

export function input(over: Partial<OrderInput> = {}): OrderInput {
  return { name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null, ...over };
}
export function newOrder(flags: Partial<OrderInput> = {}, name = 'Посуда') {
  const c = addContainer('MSCU 123456-7', '123 контейнер');
  return addOrder(c, input({ name, ...flags }), '');
}
export const task = (id: string) => getState().tasks.find((t) => t.id === id)!;
export function byTitle(orderId: string, title: string): Task {
  const t = orderTasks(getState(), orderId).find((x) => x.title === title);
  if (!t) throw new Error(`В заказе нет задачи «${title}»`);
  return t;
}
export const stageTitles = (orderId: string, stage: string) => orderTasks(getState(), orderId).filter((t) => t.stage === stage).map((t) => t.title);
