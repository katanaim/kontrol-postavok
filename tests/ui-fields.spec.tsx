/**
 * Поля ввода: разбор сумм (A2-11), автосохранение суммы и названия (A6-34/A6-37), черновик комментария,
 * выбор даты на компьютере и планшете (showPicker), удаление комментария через корзину.
 * Запуск: npx vitest run tests/ui-fields.spec.tsx
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createElement, act } from 'react';

vi.mock('../src/ui/kit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/kit')>();
  return { ...actual, ask: vi.fn(async () => false) };
});

import * as kit from '../src/ui/kit';
import { MoneyInput, DateField } from '../src/ui/kit';
import { parseMoney } from '../src/dates';
import { addComment, addContainer, addCustomTask, addOrder, getState, liveComments, wipeLocal } from '../src/store';
import { Comments } from '../src/ui/Comments';
import { TaskScreen } from '../src/screens/TaskScreen';
import { TransportScreen } from '../src/screens/TransportScreen';
import { render, unmount, click, setValue, blur, input } from './ui-helpers';

const ask = vi.mocked(kit.ask);
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => { wipeLocal(); ask.mockReset(); ask.mockResolvedValue(false); location.hash = ''; });
afterEach(async () => { await unmount(); });

describe('разбор суммы (A2-11)', () => {
  it.each([
    ['4 500', 4500], ['4 500', 4500], ['4500,50', 4500.5], ['1.234,56', 1234.56], ['4,500.50', 4500.5],
    ['1 234 567,89', 1234567.89], ['12 000', 12000], ['1,25', 1.25], ['0,5', 0.5], ['4,500', 4500], ['4500 ₽', 4500],
  ])('«%s» → %s', (text, n) => { expect(parseMoney(text)).toBe(n); });
  it('пусто — null; не число — undefined (не «пусто»)', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('   ')).toBeNull();
    expect(parseMoney('abc')).toBeUndefined();
    expect(parseMoney('..')).toBeUndefined();
  });
});

describe('поле суммы', () => {
  it('сохраняет само после паузы в вводе, без ухода с поля', async () => {
    const onChange = vi.fn();
    const host = await render(createElement(MoneyInput, { value: null, onChange }));
    const el = host.querySelector('input')!;
    await setValue(el, '4 500');
    expect(onChange).not.toHaveBeenCalled();
    await sleep(700);
    expect(onChange).toHaveBeenCalledWith(4500);
    expect(el.value).toBe('4 500'); // текст во время ввода не переформатируется
  });

  it('непонятный ввод не стирает прежнюю сумму', async () => {
    const onChange = vi.fn();
    const host = await render(createElement(MoneyInput, { value: 300, onChange }));
    const el = host.querySelector('input')!;
    await setValue(el, 'abc');
    await blur(el);
    expect(onChange).not.toHaveBeenCalled();
    expect(el.getAttribute('aria-invalid')).toBe('true');
    await setValue(el, '1.234,56');
    await blur(el);
    expect(onChange).toHaveBeenCalledWith(1234.56);
    expect(el.getAttribute('aria-invalid')).toBeNull();
  });

  it('незавершённый ввод сохраняется при уходе с экрана', async () => {
    const c = addContainer('1', '123 контейнер');
    const host = await render(createElement(TransportScreen, { id: c }));
    await setValue(host.querySelector('input.num'), '4500');
    await unmount();
    expect(getState().containers[0].transport.freight.amount).toBe(4500);
  });

  it('нажатие на строку суммы ставит курсор в поле', async () => {
    const c = addContainer('1', '123 контейнер');
    const host = await render(createElement(TransportScreen, { id: c }));
    const row = host.querySelector('input.num')!.closest('.group-row')!;
    await click(row.querySelector('.row-label'));
    expect(document.activeElement).toBe(host.querySelector('input.num'));
  });
});

describe('выбор даты', () => {
  it('нажатие на поле и на всю строку открывает системный выбор даты (компьютер, планшет)', async () => {
    const showPicker = vi.fn();
    Object.defineProperty(HTMLInputElement.prototype, 'showPicker', { value: showPicker, configurable: true });
    try {
      const host = await render(createElement('label', { className: 'group-row' },
        createElement('span', { className: 'row-label' }, 'Срок'),
        createElement(DateField, { value: null, onChange: () => {}, placeholder: 'Без срока' })));
      await click(host.querySelector('input[type="date"]'));
      expect(showPicker).toHaveBeenCalledTimes(1);
      await click(host.querySelector('.row-label'));
      expect(showPicker).toHaveBeenCalledTimes(2);
      expect(host.textContent).toContain('Без срока');

      const div = await render(createElement('div', { className: 'group-row' },
        createElement('span', { className: 'row-label' }, 'ETD'),
        createElement(DateField, { value: '2026-12-20', onChange: () => {}, placeholder: 'Указать', label: 'ETD' })));
      await click(div.querySelector('.row-label'));
      expect(showPicker).toHaveBeenCalledTimes(3);
      expect(div.textContent).toContain('20.12.2026');
      expect(div.querySelector('input')?.getAttribute('aria-label')).toBe('ETD');
    } finally {
      delete (HTMLInputElement.prototype as { showPicker?: unknown }).showPicker;
    }
  });

  it('пустые даты транспорта показывают «Указать»', async () => {
    const c = addContainer('1', '123 контейнер');
    const host = await render(createElement(TransportScreen, { id: c }));
    expect([...host.querySelectorAll('.date-value')].map((x) => x.textContent)).toEqual(['Указать', 'Указать', 'Указать']);
  });
});

describe('название своей задачи', () => {
  it('сохраняется само после паузы и при уходе с экрана', async () => {
    const o = addOrder(addContainer('1', '123 контейнер'), input(), '');
    const t = addCustomTask(o, 'Позвонить', 'extra', null, '');
    const host = await render(createElement(TaskScreen, { id: t }));
    const area = host.querySelector('textarea.task-title-input')!;
    await setValue(area, 'Позвонить на склад ');
    await sleep(700);
    expect(getState().tasks.find((x) => x.id === t)!.title).toBe('Позвонить на склад');
    expect((area as HTMLTextAreaElement).value).toBe('Позвонить на склад '); // пробел в конце не съеден
    await setValue(area, 'Позвонить на склад в пятницу');
    await unmount();
    expect(getState().tasks.find((x) => x.id === t)!.title).toBe('Позвонить на склад в пятницу');
  });
});

describe('комментарии', () => {
  it('ненаписанный текст сохраняется как черновик', async () => {
    const c = addContainer('1', '123 контейнер');
    let host = await render(createElement(Comments, { type: 'container', id: c, title: 'Заметки' }));
    await setValue(host.querySelector('.composer textarea'), 'Позвонить перевозчику');
    await unmount();
    host = await render(createElement(Comments, { type: 'container', id: c, title: 'Заметки' }));
    expect((host.querySelector('.composer textarea') as HTMLTextAreaElement).value).toBe('Позвонить перевозчику');
    await click(host.querySelector('[aria-label="Добавить"]'));
    expect(liveComments(getState(), 'container', c).map((x) => x.text)).toEqual(['Позвонить перевозчику']);
    await unmount();
    host = await render(createElement(Comments, { type: 'container', id: c, title: 'Заметки' }));
    expect((host.querySelector('.composer textarea') as HTMLTextAreaElement).value).toBe('');
  });

  it('удаление — с вопросом «Удалить комментарий?» и пометкой про корзину; удалённый не показывается', async () => {
    const c = addContainer('1', '123 контейнер');
    addComment('container', c, 'Первая заметка');
    const host = await render(createElement(Comments, { type: 'container', id: c, title: 'Заметки' }));
    ask.mockResolvedValueOnce(true);
    await click(host.querySelector('[aria-label="Удалить"]'));
    expect(ask.mock.calls[0][0]).toMatchObject({ title: 'Удалить комментарий?', text: 'Его можно будет вернуть из корзины.', danger: true });
    expect(host.textContent).not.toContain('Первая заметка');
  });
});
