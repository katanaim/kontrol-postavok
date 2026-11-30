import { describe, it, expect, beforeEach } from 'vitest';
import * as S from '../src/store';
import { DEFAULT_REMIND_TIME } from '../src/colors';

const input = (o: Partial<S.OrderInput> = {}): S.OrderInput => ({
  name: 'Заказ', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: 500000, discount: false, advance: 100000, deposit: 0, ...o,
});
const balanceTask = (orderId: string) => S.getState().tasks.find((t) => t.orderId === orderId && t.key === 'balance')!;

describe('модель: цвета, время, баланс', () => {
  beforeEach(() => S.wipeLocal());

  it('новые контейнеры получают разные цвета, задачи — цвет контейнера, можно поменять', () => {
    const a = S.addContainer('1', 'A'); const b = S.addContainer('2', 'B');
    const s = S.getState();
    const ca = S.containerColor(s.containers.find((c) => c.id === a)!);
    const cb = S.containerColor(s.containers.find((c) => c.id === b)!);
    expect(ca).not.toBe(cb);
    const o = S.addOrder(a, input(), '');
    const t = S.orderTasks(S.getState(), o)[0];
    expect(S.taskColor(S.getState(), t)).toBe(ca);
    S.setTaskColor(t.id, 'red');
    expect(S.taskColor(S.getState(), S.getState().tasks.find((x) => x.id === t.id)!)).toBe('red');
    S.setContainerColor(a, 'green');
    expect(S.taskColor(S.getState(), S.orderTasks(S.getState(), o)[1])).toBe('green');
  });

  it('старые данные без новых полей работают: цвет по умолчанию постоянный, время 11:00', () => {
    const a = S.addContainer('1', 'A');
    const st = JSON.parse(JSON.stringify(S.getState()));
    delete st.containers[0].color;
    S.applyRemote(st);
    const c = S.getState().containers.find((x) => x.id === a)!;
    expect(S.containerColor(c)).toBe(S.containerColor(c));
    const o = S.addOrder(a, input(), '');
    expect(S.remindTimeOf(S.orderTasks(S.getState(), o)[0])).toBe(DEFAULT_REMIND_TIME);
  });

  it('время напоминания задаётся и сбрасывает отметку «уже напомнили»', () => {
    const o = S.addOrder(S.addContainer('1', 'A'), input(), '');
    const t = S.orderTasks(S.getState(), o)[0];
    S.markNotified(`task:${t.id}`);
    S.setTaskTime(t.id, '09:30');
    const t2 = S.getState().tasks.find((x) => x.id === t.id)!;
    expect(S.remindTimeOf(t2)).toBe('09:30');
    expect(S.getState().notified[`task:${t.id}`]).toBe('');
    S.setTaskTime(t.id, null);
    expect(S.remindTimeOf(S.getState().tasks.find((x) => x.id === t.id)!)).toBe(DEFAULT_REMIND_TIME);
  });

  it('дата оплаты баланса в заказе = срок задачи «Оплатили ли баланс?» и обратно', () => {
    const c = S.addContainer('1', 'A');
    const o = S.addOrder(c, input({ balance: 400000, balanceDate: '2026-12-10' }), '');
    expect(balanceTask(o).due).toBe('2026-12-10');
    const ord = S.getState().orders.find((x) => x.id === o)!;
    const { id: _i, containerId: _c, status: _s, doneAt: _d, createdAt: _cr, pos: _p, deletedAt: _del, ...rest } = ord;
    S.updateOrder(o, { ...rest, balanceDate: '2026-12-20' }, false);
    expect(balanceTask(o).due).toBe('2026-12-20');
    S.setTaskDue(balanceTask(o).id, '2026-12-25');
    expect(S.getState().orders.find((x) => x.id === o)!.balanceDate).toBe('2026-12-25');
    expect(S.getState().orders.find((x) => x.id === o)!.balance).toBe(400000);
  });
});
