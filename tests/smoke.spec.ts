import { describe, it, expect, beforeEach } from 'vitest';
import { addContainer, addOrder, getState, wipeLocal, orderTasks } from '../src/store';

describe('окружение тестов', () => {
  beforeEach(() => wipeLocal());
  it('создаёт контейнер и заказ с чек-листом', () => {
    const c = addContainer('N1', 'Тест');
    const o = addOrder(c, { name: 'A', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null }, '');
    expect(getState().containers).toHaveLength(1);
    expect(orderTasks(getState(), o).length).toBe(19);
  });
});
