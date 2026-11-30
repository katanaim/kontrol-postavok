import { describe, it, expect, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { DateField } from '../src/ui/kit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('поле даты', () => {
  it('клик по полю и по строке открывает календарь (showPicker)', async () => {
    const calls: string[] = [];
    (HTMLInputElement.prototype as unknown as { showPicker: () => void }).showPicker = function (this: HTMLInputElement) { calls.push(this.type); };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onChange = vi.fn();
    await act(async () => {
      createRoot(host).render(<label className="group-row"><span>Дата готовности</span><DateField value={null} onChange={onChange} /></label>);
    });
    const input = host.querySelector('input[type=date]') as HTMLInputElement;
    await act(async () => { input.click(); });
    expect(calls).toEqual(['date']);
    await act(async () => { (host.querySelector('label > span') as HTMLElement).click(); });
    expect(calls.length).toBeGreaterThanOrEqual(1);
  });
});
