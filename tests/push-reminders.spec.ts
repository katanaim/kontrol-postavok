// Общий расчёт напоминаний (supabase/functions/_shared/reminders.ts): его используют и сайт (src/notify.ts),
// и сервер push (supabase/functions/send-reminders). Модуль чистый: «сейчас» передаётся явно.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  dueReminders, selectForPush, shownLocally, localNow, validTimeZone, normTime, remindTimeOf, addDaysISO, taskDueDate,
  DEFAULT_REMIND_TIME, READY_REMIND_TIME, type Reminder,
} from '../supabase/functions/_shared/reminders';
import { DEFAULT_REMIND_TIME as APP_DEFAULT_TIME } from '../src/colors';
import {
  addContainer, addOrder, addCustomTask, getState, wipeLocal, setTaskDue, setTransport, toggleTask, setTaskTime,
  setOrderStatus, setArchived, deleteContainer, isLive, dueOf, type OrderInput,
} from '../src/store';

// ---------- Данные в формате app_state ----------

type AnyRec = Record<string, unknown>;
const D = '2026-12-01';

const container = (over: AnyRec = {}): AnyRec => ({
  id: 'c1', number: 'MSKU1', name: '123 контейнер', createdAt: 0, pos: 0, archived: false, deletedAt: null,
  transport: { etd: null, eta: null, loadDate: null, freight: { amount: null, cur: 'USD' }, rail: { amount: null, cur: 'RUB' } },
  ...over,
});
const order = (over: AnyRec = {}): AnyRec => ({
  id: 'o1', containerId: 'c1', name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: null, discount: false, advance: null, deposit: null, status: 'active', doneAt: null, createdAt: 0, pos: 0, deletedAt: null,
  ...over,
});
const task = (over: AnyRec = {}): AnyRec => ({
  id: 't1', orderId: 'o1', key: 'labels', title: 'Сделать этикетки', kind: 'standard', stage: 'production', pos: 0,
  due: null, etaOffset: null, note: '', done: false, doneAt: null, history: [], createdAt: 0, deletedAt: null,
  ...over,
});
const state = (parts: { containers?: AnyRec[]; orders?: AnyRec[]; tasks?: AnyRec[]; notified?: AnyRec } = {}) => ({
  version: 1, containers: parts.containers ?? [container()], orders: parts.orders ?? [order()], tasks: parts.tasks ?? [],
  comments: [], transportHistory: [], notified: parts.notified ?? {}, lastBackup: null,
});
const keys = (list: Reminder[]) => list.map((r) => r.key);

describe('время и даты', () => {
  it('время по умолчанию одно и то же в приложении и в общем модуле — 11:00', () => {
    expect(DEFAULT_REMIND_TIME).toBe('11:00');
    expect(APP_DEFAULT_TIME).toBe(DEFAULT_REMIND_TIME);
    expect(READY_REMIND_TIME).toBe('11:00');
  });

  it('normTime: приводит к HH:MM, отбрасывает неверное', () => {
    expect(normTime('9:05')).toBe('09:05');
    expect(normTime('09:05')).toBe('09:05');
    expect(normTime(' 15:30 ')).toBe('15:30');
    expect(normTime('15:30:45')).toBe('15:30');
    expect(normTime('00:00')).toBe('00:00');
    expect(normTime('23:59')).toBe('23:59');
    for (const bad of ['24:00', '12:60', '1230', '', 'утром', null, undefined, 930, '12:5']) expect(normTime(bad)).toBeNull();
  });

  it('remindTimeOf: своё время задачи или 11:00', () => {
    expect(remindTimeOf({ time: '08:15' })).toBe('08:15');
    expect(remindTimeOf({ time: null })).toBe('11:00');
    expect(remindTimeOf({})).toBe('11:00');
    expect(remindTimeOf({ time: 'мусор' })).toBe('11:00');
  });

  it('addDaysISO: через границы месяца и года, назад и вперёд, без сдвига на летнее время', () => {
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysISO('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDaysISO('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDaysISO('2026-12-10', -3)).toBe('2026-12-07');
    expect(addDaysISO('2026-03-29', 1)).toBe('2026-03-30'); // переход на летнее время в Европе
    expect(addDaysISO('2026-10-25', 1)).toBe('2026-10-26');
    expect(addDaysISO('2026-12-01', 0)).toBe('2026-12-01');
  });

  it('localNow: местные дата и время в поясе устройства, полночь — 00:00', () => {
    const at = new Date(Date.UTC(2026, 11, 1, 21, 30)); // 21:30 UTC
    expect(localNow('Europe/Moscow', at)).toEqual({ date: '2026-12-02', time: '00:30' });
    expect(localNow('UTC', at)).toEqual({ date: '2026-12-01', time: '21:30' });
    expect(localNow('America/New_York', at)).toEqual({ date: '2026-12-01', time: '16:30' });
    expect(localNow('Asia/Yekaterinburg', at)).toEqual({ date: '2026-12-02', time: '02:30' });
    expect(localNow('Europe/Moscow', new Date(Date.UTC(2026, 11, 1, 21, 0)))).toEqual({ date: '2026-12-02', time: '00:00' });
    expect(localNow('Europe/Moscow', new Date(Date.UTC(2026, 11, 1, 8, 0)))).toEqual({ date: '2026-12-01', time: '11:00' });
  });

  it('validTimeZone: известный пояс — как есть, неизвестный — null', () => {
    expect(validTimeZone('Europe/Moscow')).toBe('Europe/Moscow');
    expect(validTimeZone('Asia/Vladivostok')).toBe('Asia/Vladivostok');
    for (const bad of ['Mars/Olympus', '', null, 42, 'x'.repeat(100)]) expect(validTimeZone(bad)).toBeNull();
  });
});

describe('задачи: срок сегодня', () => {
  const s = state({ tasks: [task({ due: D })] });

  it('до 11:00 — ничего, с 11:00 и до конца дня — «Срок сегодня»', () => {
    for (const t of ['00:00', '07:00', '10:59']) expect(dueReminders(s, D, t)).toEqual([]);
    for (const t of ['11:00', '11:01', '18:30', '23:59']) {
      expect(dueReminders(s, D, t)).toEqual([{
        key: 'task:t1', kind: 'task', tag: 'task:t1', time: '11:00', url: '#/t/t1',
        title: '123 контейнер — Сделать этикетки', body: 'Срок сегодня',
      }]);
    }
  });

  it('своё время задачи: 09:30 — с 09:30, 15:00 — не в 11:00, а с 15:00', () => {
    const early = state({ tasks: [task({ due: D, time: '09:30' })] });
    expect(dueReminders(early, D, '09:29')).toEqual([]);
    expect(dueReminders(early, D, '09:30')).toMatchObject([{ key: 'task:t1', time: '09:30', body: 'Срок сегодня' }]);
    const late = state({ tasks: [task({ due: D, time: '15:00' })] });
    expect(dueReminders(late, D, '11:00')).toEqual([]);
    expect(dueReminders(late, D, '14:59')).toEqual([]);
    expect(dueReminders(late, D, '15:00')).toMatchObject([{ time: '15:00' }]);
  });

  it('неверное время задачи — как без времени (11:00)', () => {
    const s2 = state({ tasks: [task({ due: D, time: '25:99' })] });
    expect(dueReminders(s2, D, '10:59')).toEqual([]);
    expect(dueReminders(s2, D, '11:00')).toMatchObject([{ time: '11:00' }]);
  });

  it('срок в будущем — ни днём раньше', () => {
    const s2 = state({ tasks: [task({ due: addDaysISO(D, 1) })] });
    expect(dueReminders(s2, D, '23:59')).toEqual([]);
    expect(dueReminders(s2, addDaysISO(D, 1), '11:00')).toHaveLength(1);
  });

  it('без срока — ничего', () => {
    expect(dueReminders(state({ tasks: [task()] }), D, '23:59')).toEqual([]);
  });

  it('несколько задач — каждая отдельным напоминанием со своим tag', () => {
    const s2 = state({
      containers: [container(), container({ id: 'c2', name: '112 контейнер' })],
      orders: [order(), order({ id: 'o2', containerId: 'c2', name: 'Игрушки' })],
      tasks: [task({ due: D }), task({ id: 't2', title: 'Согласовать образцы', due: D }), task({ id: 't3', orderId: 'o2', title: 'Эмитировать коды', due: D })],
    });
    const list = dueReminders(s2, D, '11:00');
    expect(list.map((r) => r.title)).toEqual(['123 контейнер — Сделать этикетки', '123 контейнер — Согласовать образцы', '112 контейнер — Эмитировать коды']);
    expect(new Set(list.map((r) => r.tag)).size).toBe(3);
  });
});

describe('задачи: просрочено — каждый день в то же время', () => {
  it('после срока — «Просрочено» каждый день с её времени, не раньше', () => {
    const s = state({ tasks: [task({ due: D, time: '14:00' })] });
    for (let n = 1; n <= 5; n++) {
      const day = addDaysISO(D, n);
      expect(dueReminders(s, day, '13:59')).toEqual([]);
      expect(dueReminders(s, day, '14:00')).toMatchObject([{ key: 'task:t1', body: 'Просрочено', time: '14:00' }]);
    }
  });

  it('давно просроченная задача — тоже «Просрочено»', () => {
    const s = state({ tasks: [task({ due: '2025-01-15' })] });
    expect(dueReminders(s, D, '11:00')).toMatchObject([{ body: 'Просрочено' }]);
  });

  it('выполненная или удалённая задача — ничего', () => {
    expect(dueReminders(state({ tasks: [task({ due: D, done: true })] }), D, '12:00')).toEqual([]);
    expect(dueReminders(state({ tasks: [task({ due: D, deletedAt: 5 })] }), D, '12:00')).toEqual([]);
  });
});

describe('задачи от ETA', () => {
  const withEta = (eta: string | null, over: AnyRec = {}) => state({
    containers: [container({ transport: { ...(container().transport as AnyRec), eta } })],
    tasks: [task({ id: 'tp', key: 'tp_calc', title: 'Получить расчёт ТП', etaOffset: -3, ...over }), task({ id: 'tx', key: 'telex', title: 'Китаец прислал телекс?', etaOffset: -2 })],
  });

  it('срок = ETA + смещение: ТП за 3 дня, телекс за 2', () => {
    const s = withEta('2026-12-10');
    expect(dueReminders(s, '2026-12-06', '23:59')).toEqual([]);
    expect(dueReminders(s, '2026-12-07', '11:00')).toMatchObject([{ key: 'task:tp', body: 'Срок сегодня' }]);
    expect(dueReminders(s, '2026-12-08', '11:00')).toMatchObject([
      { key: 'task:tp', body: 'Просрочено' },
      { key: 'task:tx', body: 'Срок сегодня' },
    ]);
  });

  it('через границу месяца и года', () => {
    const s = withEta('2027-01-02');
    expect(keys(dueReminders(s, '2026-12-30', '11:00'))).toEqual(['task:tp']);
    expect(keys(dueReminders(s, '2026-12-31', '11:00'))).toEqual(['task:tp', 'task:tx']);
  });

  it('смещение важнее своей даты: при etaOffset дата due не используется', () => {
    const s = withEta('2026-12-20', { due: D });
    expect(dueReminders(s, D, '23:59')).toEqual([]);
    expect(taskDueDate(task({ etaOffset: -3, due: D }), container({ transport: { eta: '2026-12-20' } }))).toBe('2026-12-17');
  });

  it('ETA не задан — срока нет; положительное смещение тоже работает', () => {
    expect(dueReminders(withEta(null), '2027-06-01', '23:59')).toEqual([]);
    const s = state({ containers: [container({ transport: { eta: '2026-12-01' } })], tasks: [task({ etaOffset: 5 })] });
    expect(dueReminders(s, '2026-12-05', '23:59')).toEqual([]);
    expect(dueReminders(s, '2026-12-06', '11:00')).toMatchObject([{ body: 'Срок сегодня' }]);
  });
});

describe('что не напоминает: архив, корзина, завершённые заказы', () => {
  const due = [task({ due: D })];
  it.each([
    ['контейнер в архиве', { containers: [container({ archived: true })] }],
    ['контейнер в корзине', { containers: [container({ deletedAt: 1 })] }],
    ['контейнера нет', { containers: [] }],
    ['заказ завершён', { orders: [order({ readyAt: D, status: 'done' })] }],
    ['заказ в корзине', { orders: [order({ readyAt: D, deletedAt: 1 })] }],
    ['заказа нет', { orders: [] }],
  ])('%s — ни задачи, ни готовность', (_name, parts) => {
    const s = state({ tasks: due, orders: [order({ readyAt: D })], ...parts });
    expect(dueReminders(s, D, '12:00')).toEqual([]);
  });

  it('контрольный случай: живой заказ с готовностью и задачей — оба напоминания', () => {
    const s = state({ tasks: due, orders: [order({ readyAt: D })] });
    expect(keys(dueReminders(s, D, '12:00'))).toEqual(['task:t1', `ready:o1:${D}`]);
  });
});

describe('готовность заказа', () => {
  it('в день готовности с 11:00 — «Сегодня дата готовности заказа»; ключ — заказ + дата', () => {
    const s = state({ orders: [order({ readyAt: D })] });
    expect(dueReminders(s, D, '10:59')).toEqual([]);
    expect(dueReminders(s, D, '11:00')).toEqual([{
      key: `ready:o1:${D}`, kind: 'ready', tag: `ready:o1:${D}`, time: '11:00', url: '#/o/o1',
      title: '123 контейнер — Посуда', body: 'Сегодня дата готовности заказа',
    }]);
  });

  it('дата прошла — догоняющее «Наступила дата готовности заказа»; будущая — ничего', () => {
    expect(dueReminders(state({ orders: [order({ readyAt: '2026-11-20' })] }), D, '11:00')).toMatchObject([{ body: 'Наступила дата готовности заказа' }]);
    expect(dueReminders(state({ orders: [order({ readyAt: addDaysISO(D, 1) })] }), D, '23:59')).toEqual([]);
  });

  it('заказ с новинками — напоминает получить образцы', () => {
    const [r] = dueReminders(state({ orders: [order({ readyAt: D, novelties: true })] }), D, '11:00');
    expect(r.body).toBe('Сегодня дата готовности заказа. Не забыть получить образцы.');
  });

  it('своё время задач на готовность не влияет — всегда 11:00', () => {
    const s = state({ orders: [order({ readyAt: D })], tasks: [task({ due: D, time: '08:00' })] });
    expect(keys(dueReminders(s, D, '08:00'))).toEqual(['task:t1']);
    expect(keys(dueReminders(s, D, '11:00'))).toEqual(['task:t1', `ready:o1:${D}`]);
  });
});

describe('устойчивость к старым и повреждённым данным', () => {
  it('пустое и мусорное состояние — без ошибок и без напоминаний', () => {
    for (const s of [null, undefined, 0, 'x', [], {}, { tasks: 'x', orders: null, containers: 5 }, { tasks: [null, 1, 'x'], orders: [null], containers: [null] }]) {
      expect(dueReminders(s, D, '12:00')).toEqual([]);
    }
  });

  it('неверные даты не дают напоминаний', () => {
    const s = state({ orders: [order({ readyAt: '01.12.2026' })], tasks: [task({ due: 'завтра' })] });
    expect(dueReminders(s, D, '23:59')).toEqual([]);
  });

  it('старые задачи без поля time — 11:00', () => {
    const t = task({ due: D });
    delete t.time;
    expect(dueReminders(state({ tasks: [t] }), D, '11:00')).toMatchObject([{ time: '11:00' }]);
  });
});

describe('совпадает с правилами приложения (store.ts) на настоящих действиях', () => {
  const ORDER: OrderInput = { name: 'Посуда', novelties: true, chz: true, atk: true, placedAt: null, readyAt: null, amount: null, discount: false, advance: null, deposit: null };
  beforeEach(() => wipeLocal());

  it('напоминания по задачам = живые невыполненные задачи со сроком ≤ сегодня (dueOf, isLive)', () => {
    const c1 = addContainer('1', '123 контейнер');
    const c2 = addContainer('2', 'Архивный');
    const c3 = addContainer('3', 'Удалённый');
    const o1 = addOrder(c1, ORDER, '');
    const o2 = addOrder(c1, { ...ORDER, name: 'Завершённый' }, '');
    const o3 = addOrder(c2, ORDER, '');
    const o4 = addOrder(c3, ORDER, '');
    setTransport(c1, 'eta', '2026-12-05');
    setTransport(c2, 'eta', '2026-12-05');
    const tasksOf = (o: string) => getState().tasks.filter((t) => t.orderId === o);
    tasksOf(o1).slice(0, 6).forEach((t, i) => setTaskDue(t.id, addDaysISO(D, i - 3)));
    tasksOf(o2).slice(0, 2).forEach((t) => setTaskDue(t.id, D));
    tasksOf(o3).slice(0, 2).forEach((t) => setTaskDue(t.id, D));
    tasksOf(o4).slice(0, 2).forEach((t) => setTaskDue(t.id, D));
    addCustomTask(o1, 'Своя', 'extra', D, '');
    toggleTask(tasksOf(o1)[1].id);
    setTaskTime(tasksOf(o1)[2].id, '18:00');
    setOrderStatus(o2, 'done');
    setArchived(c2, true);
    deleteContainer(c3);

    for (let n = -1; n <= 6; n++) {
      const day = addDaysISO(D, n);
      const s = getState();
      const expected = s.tasks
        .filter((t) => isLive(s, t) && !t.done && !!dueOf(t, s) && dueOf(t, s)! <= day)
        .map((t) => `task:${t.id}`);
      const got = dueReminders(s, day, '23:59').filter((r) => r.kind === 'task').map((r) => r.key);
      expect(got.sort(), day).toEqual(expected.sort());
      expect(got.length, `${day}: проверка не пустая`).toBeGreaterThan(0);
    }
  });
});

describe('shownLocally: что сайт уже показал', () => {
  const t = { kind: 'task' } as Reminder;
  const r = { kind: 'ready' } as Reminder;
  it('задача — только если сегодня; готовность — если когда-либо', () => {
    expect(shownLocally(t, D, D)).toBe(true);
    expect(shownLocally(t, '2026-11-30', D)).toBe(false);
    expect(shownLocally(t, '', D)).toBe(false); // отметку сбросили (срок перенесли, вернули в работу)
    expect(shownLocally(t, undefined, D)).toBe(false);
    expect(shownLocally(r, '2026-11-01', D)).toBe(true);
    expect(shownLocally(r, '', D)).toBe(false);
    expect(shownLocally(r, undefined, D)).toBe(false);
  });
});

describe('selectForPush: что отправить на устройство', () => {
  const T = { key: 'task:t1', kind: 'task', time: '11:00' } as Reminder;
  const T15 = { key: 'task:t2', kind: 'task', time: '15:00' } as Reminder;
  const R = { key: `ready:o1:${D}`, kind: 'ready', time: '11:00' } as Reminder;
  const old = { date: '2026-11-01', time: '10:00' };
  const pick = (ctx: Partial<Parameters<typeof selectForPush>[1]>, list: Reminder[] = [T, T15, R]) =>
    selectForPush(list, { date: D, sent: [], subscribedAt: old, ...ctx }).map((r) => r.key);

  it('ничего не отправлено — отправляется всё', () => {
    expect(pick({})).toEqual(['task:t1', 'task:t2', `ready:o1:${D}`]);
  });

  it('задача — не чаще раза в день: вчерашняя отправка не мешает, сегодняшняя — да', () => {
    expect(pick({ sent: [{ key: 'task:t1', day: '2026-11-30' }] })).toContain('task:t1');
    expect(pick({ sent: [{ key: 'task:t1', day: D }] })).not.toContain('task:t1');
  });

  it('готовность — один раз на устройство, в любой из дней', () => {
    expect(pick({ sent: [{ key: `ready:o1:${D}`, day: '2026-11-20' }] })).not.toContain(`ready:o1:${D}`);
  });

  it('готовность, которую сайт уже показал в прошлый день, второй раз не присылается; сегодняшняя отметка — присылается', () => {
    expect(pick({ notified: { [`ready:o1:${D}`]: '2026-11-28' } })).not.toContain(`ready:o1:${D}`);
    expect(pick({ notified: { [`ready:o1:${D}`]: D } })).toContain(`ready:o1:${D}`);
    expect(pick({ notified: { [`ready:o1:${D}`]: '' } })).toContain(`ready:o1:${D}`);
  });

  it('день подписки: что сайт уже показал сегодня до неё, не дублируется; что наступит позже — приходит', () => {
    const notified = { 'task:t1': D, 'task:t2': D, [`ready:o1:${D}`]: D };
    // Подписались в 15:30: напоминания на 11:00 и 15:00 сайт уже показал — повтора нет.
    expect(pick({ notified, subscribedAt: { date: D, time: '15:30' } })).toEqual([]);
    // Подписались в 12:00: на 11:00 уже показано, а на 15:00 (показано другим устройством позже) — приходит.
    expect(pick({ notified, subscribedAt: { date: D, time: '12:00' } })).toEqual(['task:t2']);
    // Подписка старая — показ сайтом на другом устройстве не мешает push на это.
    expect(pick({ notified })).toEqual(['task:t1', 'task:t2', `ready:o1:${D}`]);
    // Сайт ещё не показывал — после подписки приходит.
    expect(pick({ notified: {}, subscribedAt: { date: D, time: '15:30' } })).toEqual(['task:t1', 'task:t2', `ready:o1:${D}`]);
  });

  it('просроченная задача, показанная сайтом вчера, сегодня приходит снова', () => {
    expect(pick({ notified: { 'task:t1': '2026-11-30' }, subscribedAt: { date: D, time: '15:30' } })).toContain('task:t1');
  });

  it('повреждённые отметки не мешают', () => {
    expect(pick({ notified: 'x' })).toHaveLength(3);
    expect(pick({ notified: { 'task:t1': 5, [`ready:o1:${D}`]: true } })).toHaveLength(3);
  });
});
