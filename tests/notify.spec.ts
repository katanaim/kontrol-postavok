// Напоминания (src/notify.ts → runReminders) по ТЗ §14.1–14.7 и §10.3.
// Notification API подменён: разрешение «granted», каждое показанное уведомление записывается.
// navigator.serviceWorker.getRegistration() → undefined, поэтому код показывает new Notification().
// Время — vi.useFakeTimers() + vi.setSystemTime() в местном времени устройства (как в src/dates.ts).
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import {
  addContainer, addOrder, addCustomTask, getState, wipeLocal, setTaskDue, toggleTask, setTransport,
  updateOrder, setOrderStatus, setArchived, deleteContainer, deleteOrder, deleteTask, restoreItem,
  trashItems, applyRemote, setTaskTime, type OrderInput, type Task, type State,
} from '../src/store';
import { mergeStates } from '../src/merge';
import { runReminders, startReminders, NOTIFY_HOUR } from '../src/notify';
import { PUSH_KEY, OFF_KEY } from '../src/push';
import { addDays } from '../src/dates';

// Часовой пояс фиксируем (Москва, без летнего времени), чтобы результат не зависел от машины.
// Node применяет новое значение process.env.TZ сразу, без перезапуска (так же проверяется смена пояса).
declare const process: { env: Record<string, string | undefined> }; // @types/node в проекте нет
const ORIGINAL_TZ = process.env.TZ;
const TEST_TZ = 'Europe/Moscow';
process.env.TZ = TEST_TZ;
afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

// ---------- Подмена Notification API ----------

type Shown = { title: string; body?: string; tag?: string; renotify?: boolean; data?: unknown };
type Opts = NotificationOptions & { renotify?: boolean };
let shown: Shown[] = [];

class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = async () => FakeNotification.permission;
  title: string;
  options: Opts;
  constructor(title: string, options: Opts = {}) {
    this.title = title;
    this.options = options;
    shown.push({ title, body: options.body, tag: options.tag, renotify: options.renotify, data: options.data });
  }
  close() { /* не нужно */ }
}

let sw: { getRegistration: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.useFakeTimers();
  shown = [];
  FakeNotification.permission = 'granted';
  vi.stubGlobal('Notification', FakeNotification);
  sw = { getRegistration: vi.fn(async () => undefined) };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
  wipeLocal();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  process.env.TZ = TEST_TZ;
});

// ---------- Время ----------

const D = '2026-12-01'; // «сегодня» в большинстве сценариев
const day = (n: number) => addDays(D, n);

function setNow(iso: string, h = NOTIFY_HOUR, m = 0, s = 0) {
  const [y, mo, d] = iso.split('-').map(Number);
  vi.setSystemTime(new Date(y, mo - 1, d, h, m, s));
}
async function runAt(iso: string, h = NOTIFY_HOUR, m = 0, s = 0) {
  setNow(iso, h, m, s);
  await runReminders();
}
/** Проверка каждый день в 11:00 с from по to включительно. */
async function runDaily(from: string, to: string) {
  for (let d = from; d <= to; d = addDays(d, 1)) await runAt(d);
}
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); };

// ---------- Данные ----------

const ORDER: OrderInput = {
  name: 'Посуда', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: null, discount: false, advance: null, deposit: null,
};
const newContainer = (name = '123 контейнер') => addContainer(name.split(' ')[0], name);
const newOrder = (containerId: string, patch: Partial<OrderInput> = {}) => addOrder(containerId, { ...ORDER, ...patch }, '');
function taskOf(orderId: string, key: string): Task {
  const t = getState().tasks.find((x) => x.orderId === orderId && x.key === key && !x.deletedAt);
  if (!t) throw new Error(`в заказе нет задачи ${key}`);
  return t;
}
const taskNow = (id: string) => getState().tasks.find((x) => x.id === id)!;
function editOrder(id: string, patch: Partial<OrderInput>) {
  const { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit } = getState().orders.find((o) => o.id === id)!;
  updateOrder(id, { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit, ...patch }, false);
}
/** Контейнер «123 контейнер», заказ «Посуда», задаче «Сделать этикетки» назначен срок. */
function oneTask(due: string | null) {
  const c = newContainer();
  const o = newOrder(c);
  const t = taskOf(o, 'labels');
  setTaskDue(t.id, due);
  return { c, o, t: taskNow(t.id) };
}
const LABELS = '123 контейнер — Сделать этикетки';
const titles = () => shown.map((n) => n.title);
const sorted = (a: string[]) => [...a].sort();

// =====================================================================

describe('§14.1 Время уведомлений: 11:00 по местному времени устройства', () => {
  it('до 11:00 напоминаний нет, в 11:00:00 — приходит', async () => {
    oneTask(D);
    for (const [h, m, s] of [[0, 0, 0], [7, 0, 0], [10, 30, 0], [10, 59, 59]]) await runAt(D, h, m, s);
    expect(shown).toHaveLength(0);
    await runAt(D, 11, 0, 0);
    expect(titles()).toEqual([LABELS]);
  });

  it('сайт открыли позже 11:00 — напоминание приходит сразу при открытии', async () => {
    oneTask(D);
    await runAt(D, 16, 45);
    expect(titles()).toEqual([LABELS]);
  });

  it('пока сайт открыт, напоминание приходит в течение минуты после 11:00 без действий пользователя', async () => {
    oneTask(D);
    setNow(D, 10, 59, 30);
    startReminders();
    await flush();
    expect(shown).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000); // 11:00:30 — сработал минутный таймер
    await flush();
    expect(titles()).toEqual([LABELS]);
    await vi.advanceTimersByTimeAsync(30 * 60_000); // ещё 30 проверок в тот же день
    await flush();
    expect(shown).toHaveLength(1);
  });

  it('смена часового пояса: 11:00 считается по новому местному времени, в тот же местный день повтора нет', async () => {
    oneTask(D); // срок 01.12
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 7, 30))); // 10:30 по Москве
    await runReminders();
    expect(shown).toHaveLength(0);
    process.env.TZ = 'Asia/Yekaterinburg'; // тот же момент — 12:30 по Екатеринбургу
    await runReminders();
    expect(titles()).toEqual([LABELS]);
    process.env.TZ = 'Europe/London'; // перелёт на запад: 11:30 по Лондону, всё ещё 01.12
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 11, 30)));
    await runReminders();
    expect(shown).toHaveLength(1);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 2, 10, 30))); // 02.12, 10:30 по Лондону (в Москве уже 13:30)
    await runReminders();
    expect(shown).toHaveLength(1);
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 2, 11, 0))); // 02.12, 11:00 по Лондону — новый местный день
    await runReminders();
    expect(shown).toHaveLength(2);
    expect(shown[1].body).toBe('Просрочено');
  });
});

describe('§14.2 Уведомления по задачам', () => {
  it('в день срока — одно уведомление «<контейнер> — <задача>»; повторные проверки в тот же день не дублируют', async () => {
    oneTask(D);
    for (const [h, m] of [[11, 0], [11, 1], [14, 0], [23, 59]]) await runAt(D, h, m);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: LABELS, body: 'Срок сегодня' });
  });

  it('в тексте — название контейнера (не номер) и название задачи', async () => {
    const c = addContainer('MSKU1234567', 'Ноябрьский контейнер');
    const o = newOrder(c);
    setTaskDue(taskOf(o, 'labels').id, D);
    await runAt(D);
    expect(titles()).toEqual(['Ноябрьский контейнер — Сделать этикетки']);
  });

  it('несколько задач на одну дату — отдельное уведомление на каждую, ничего не объединяется', async () => {
    const c1 = newContainer('123 контейнер');
    const c2 = newContainer('112 контейнер');
    const o1 = newOrder(c1, { name: 'Синий глаз', novelties: true });
    const o2 = newOrder(c2, { name: 'Игрушки', chz: true });
    setTaskDue(taskOf(o1, 'labels').id, D);
    setTaskDue(taskOf(o1, 'samples_ok').id, D); // условная (новинки)
    addCustomTask(o1, 'Позвонить на фабрику', 'extra', D, ''); // пользовательская
    setTaskDue(taskOf(o2, 'chz_emit').id, D); // условная (Честный знак)
    setTaskDue(taskOf(o2, 'labels').id, day(1)); // завтра — сегодня не должна прийти
    await runAt(D);
    expect(sorted(titles())).toEqual(sorted([
      '112 контейнер — Эмитировать коды',
      '123 контейнер — Позвонить на фабрику',
      '123 контейнер — Сделать этикетки',
      '123 контейнер — Согласовать образцы',
    ]));
    // У каждого уведомления свой tag — система не заменит одно уведомление другим.
    expect(new Set(shown.map((n) => n.tag)).size).toBe(4);
  });

  it('срок в будущем — ни днём раньше; в сам день — да', async () => {
    oneTask(day(3));
    await runDaily(D, day(2));
    expect(shown).toHaveLength(0);
    await runAt(day(3));
    expect(titles()).toEqual([LABELS]);
  });

  it('задачи без срока не дают уведомлений (§7.2, §11.1)', async () => {
    const c = newContainer();
    const o = newOrder(c, { novelties: true, chz: true, atk: true }); // все условные ветки; ETA не задан
    addCustomTask(o, 'Без срока', 'extra', null, '');
    await runDaily(D, day(6));
    expect(shown).toHaveLength(0);
    // Контроль: стоит назначить срок — напоминание приходит.
    setNow(day(6), 12);
    setTaskDue(taskOf(o, 'labels').id, day(6));
    await runAt(day(6), 12, 1);
    expect(titles()).toEqual([LABELS]);
  });
});

describe('§14.3 Просроченные задачи', () => {
  it('повтор каждый день в 11:00, не чаще раза в день, пока задача не выполнена', async () => {
    const { t } = oneTask(D);
    await runAt(D, 11);
    await runAt(D, 18);
    await runAt(day(1), 9); // новый день, но ещё до 11:00
    expect(shown).toHaveLength(1);
    await runAt(day(1), 11);
    await runAt(day(1), 20);
    expect(shown).toHaveLength(2);
    await runAt(day(2), 11, 30);
    expect(shown).toHaveLength(3);
    expect(titles()).toEqual([LABELS, LABELS, LABELS]);
    expect(shown.map((n) => n.body)).toEqual(['Срок сегодня', 'Просрочено', 'Просрочено']);
    setNow(day(2), 12);
    toggleTask(t.id);
    await runDaily(day(3), day(5));
    expect(shown).toHaveLength(3);
  });

  it('срок прошёл ещё до открытия сайта — одно напоминание «Просрочено» в первый же день после 11:00', async () => {
    oneTask(day(-5));
    await runAt(D, 10);
    await runAt(D, 11);
    await runAt(D, 13);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: LABELS, body: 'Просрочено' });
  });

  it('ежедневный повтор действительно оповещает: не тихая замена вчерашнего уведомления с тем же tag', async () => {
    oneTask(D);
    await runAt(D);
    await runAt(day(1));
    expect(shown).toHaveLength(2);
    const [first, second] = shown;
    // Notifications API: уведомление с тем же tag заменяет прежнее (если оно ещё не смахнуто)
    // без звука и вибрации, если не указано renotify: true.
    expect(
      second.tag !== first.tag || second.renotify === true,
      `повтор на следующий день: tag «${second.tag}» тот же, что вчера, renotify=${String(second.renotify)}`,
    ).toBe(true);
  });
});

describe('§14.4 Изменение срока', () => {
  it('перенос на более позднюю дату: по старой дате ничего, по новой — напоминание', async () => {
    const { t } = oneTask(day(2));
    setNow(D, 12);
    setTaskDue(t.id, day(5));
    await runDaily(D, day(4));
    expect(shown).toHaveLength(0);
    await runAt(day(5));
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: LABELS, body: 'Срок сегодня' });
  });

  it('перенос после того, как напоминание уже пришло: сегодня больше нет, в новую дату — снова', async () => {
    const { t } = oneTask(D);
    await runAt(D);
    setNow(D, 12);
    setTaskDue(t.id, day(1));
    await runAt(D, 12, 1);
    await runAt(D, 18);
    expect(shown).toHaveLength(1);
    await runAt(day(1));
    expect(shown).toHaveLength(2);
    expect(shown[1]).toMatchObject({ title: LABELS, body: 'Срок сегодня' });
  });

  it('перенос срока на сегодня уже после 11:00 — напоминание по новой дате приходит в тот же день', async () => {
    const { t } = oneTask(day(5));
    await runAt(D, 11);
    expect(shown).toHaveLength(0);
    setNow(D, 14);
    setTaskDue(t.id, D);
    await runAt(D, 14, 1);
    expect(titles()).toEqual([LABELS]);
  });

  it('срок убрали — напоминаний больше нет', async () => {
    const { t } = oneTask(day(-2));
    await runAt(D);
    setNow(D, 12);
    setTaskDue(t.id, null);
    await runDaily(day(1), day(3));
    expect(shown).toHaveLength(1);
  });
});

describe('§14.5 и §10.3 Выполнение и возврат в работу', () => {
  it('выполненная задача не напоминает ни в день срока, ни позже', async () => {
    const { t } = oneTask(D);
    setNow(D, 9);
    toggleTask(t.id);
    await runDaily(D, day(3));
    expect(shown).toHaveLength(0);
  });

  it('«Сделано» после напоминания отменяет все следующие напоминания по просрочке', async () => {
    const { t } = oneTask(day(-1));
    await runAt(D);
    setNow(D, 12);
    toggleTask(t.id);
    await runAt(D, 13);
    await runDaily(day(1), day(3));
    expect(shown).toHaveLength(1);
  });

  it('возврат в работу, срок уже наступил — напоминание приходит снова (в тот же день), история сохраняется', async () => {
    const { t } = oneTask(D);
    await runAt(D); // 11:00 — первое напоминание
    setNow(D, 11, 30);
    toggleTask(t.id); // Сделано
    setNow(D, 15);
    toggleTask(t.id); // Не сделано
    await runAt(D, 15, 0, 30);
    expect(shown).toHaveLength(2);
    await runAt(D, 15, 1);
    await runAt(D, 20);
    expect(shown).toHaveLength(2);
    await runAt(day(1));
    expect(shown).toHaveLength(3);
    expect(titles()).toEqual([LABELS, LABELS, LABELS]);
    const now = taskNow(t.id);
    expect(now.done).toBe(false);
    expect(now.history.map((h) => [h.from, h.to])).toEqual([[false, true], [true, false]]);
  });

  it('возврат в работу, срок ещё не наступил — напоминание в день срока, не раньше', async () => {
    const { t } = oneTask(day(3));
    setNow(D, 10);
    toggleTask(t.id); // Сделано
    setNow(day(1), 10);
    toggleTask(t.id); // Не сделано
    await runDaily(day(1), day(2));
    expect(shown).toHaveLength(0);
    await runAt(day(3));
    expect(titles()).toEqual([LABELS]);
  });
});

describe('§14.6 Даты от ETA', () => {
  const TP = '123 контейнер — Получить расчёт ТП';
  const TELEX = '123 контейнер — Китаец прислал телекс?';

  function etaOrder(eta: string | null) {
    const c = newContainer();
    const o = newOrder(c);
    if (eta) setTransport(c, 'eta', eta);
    return { c, o, tp: taskOf(o, 'tp_calc'), telex: taskOf(o, 'telex') };
  }

  it('ТП = ETA−3, телекс = ETA−2: напоминания приходят в расчётные даты', async () => {
    etaOrder('2026-12-10');
    await runDaily('2026-12-01', '2026-12-06');
    expect(shown).toHaveLength(0);
    await runAt('2026-12-07');
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ title: TP, body: 'Срок сегодня' });
    await runAt('2026-12-08');
    expect(shown.slice(1).map((n) => `${n.title} | ${n.body}`).sort()).toEqual(sorted([
      `${TELEX} | Срок сегодня`,
      `${TP} | Просрочено`,
    ]));
  });

  it('ETA перенесли позже — по старым датам ничего, по новым — напоминания', async () => {
    const { c } = etaOrder('2026-12-10');
    setNow('2026-12-02', 12);
    setTransport(c, 'eta', '2026-12-15'); // ТП → 12.12, телекс → 13.12
    await runDaily('2026-12-02', '2026-12-11');
    expect(shown).toHaveLength(0);
    await runAt('2026-12-12');
    expect(titles()).toEqual([TP]);
    await runAt('2026-12-13');
    expect(sorted(titles().slice(1))).toEqual(sorted([TELEX, TP]));
  });

  it('ETA перенесли раньше — напоминание по новой дате, сразу, если она уже наступила', async () => {
    const { c } = etaOrder('2026-12-15');
    await runAt('2026-12-05', 11);
    expect(shown).toHaveLength(0);
    setNow('2026-12-05', 13);
    setTransport(c, 'eta', '2026-12-08'); // ТП → 05.12 (сегодня), телекс → 06.12
    await runAt('2026-12-05', 13, 0, 30);
    expect(titles()).toEqual([TP]);
    await runAt('2026-12-06');
    expect(sorted(titles().slice(1))).toEqual(sorted([TELEX, TP]));
  });

  it('выполненная задача от ETA: смена ETA не возвращает её в работу и не даёт напоминаний', async () => {
    const { c, tp } = etaOrder('2026-12-10');
    setNow('2026-12-03', 12);
    toggleTask(tp.id);
    setNow('2026-12-04', 12);
    setTransport(c, 'eta', '2026-12-20'); // ТП → 17.12, телекс → 18.12
    expect(taskNow(tp.id).done).toBe(true);
    await runDaily('2026-12-04', '2026-12-18');
    expect(titles()).toEqual([TELEX]);
  });

  it('ETA не задан — у ТП и телекса нет срока; ETA стёрли — напоминания прекращаются', async () => {
    const { c } = etaOrder(null);
    await runDaily(D, day(3));
    expect(shown).toHaveLength(0);
    setNow(day(3), 12);
    setTransport(c, 'eta', day(4)); // ТП → 02.12, телекс → 03.12: обе уже просрочены
    await runAt(day(3), 12, 1);
    expect(sorted(titles())).toEqual(sorted([TELEX, TP]));
    setNow(day(3), 13);
    setTransport(c, 'eta', null);
    await runDaily(day(4), day(6));
    expect(shown).toHaveLength(2);
  });
});

describe('§14.7 Отдельное напоминание о готовности заказа', () => {
  const READY = '123 контейнер — Посуда';

  it('в день готовности в 11:00 — отдельное уведомление; до 11:00 и в другие дни — нет', async () => {
    const c = newContainer();
    newOrder(c, { readyAt: day(2) });
    await runDaily(D, day(1));
    await runAt(day(2), 10, 59, 59);
    expect(shown).toHaveLength(0);
    await runAt(day(2), 11);
    expect(shown).toHaveLength(1);
    expect(shown[0].title).toBe(READY);
    expect(shown[0].body).toMatch(/готовност/i);
    await runAt(day(2), 17);
    await runAt(day(3));
    expect(shown).toHaveLength(1);
  });

  it('приходит независимо от задачи «Подтвердить ещё раз дату готовности» и отдельно от неё', async () => {
    const c = newContainer();
    const a = newOrder(c, { name: 'Синий глаз', readyAt: D });
    const b = newOrder(c, { name: 'Игрушки', readyAt: D });
    setNow(day(-1), 12);
    toggleTask(taskOf(a, 'confirm_ready').id); // A: подтверждение уже выполнено
    setTaskDue(taskOf(b, 'confirm_ready').id, D); // B: подтверждение запланировано на тот же день
    await runAt(D);
    expect(sorted(titles())).toEqual(sorted([
      '123 контейнер — Игрушки',
      '123 контейнер — Подтвердить ещё раз дату готовности',
      '123 контейнер — Синий глаз',
    ]));
  });

  it('дату готовности перенесли — напоминание переносится, по старой дате ничего', async () => {
    const c = newContainer();
    const o = newOrder(c, { readyAt: day(2) });
    setNow(D, 12);
    editOrder(o, { readyAt: day(4) });
    await runDaily(D, day(3));
    expect(shown).toHaveLength(0);
    await runAt(day(4));
    expect(titles()).toEqual([READY]);
  });

  it('дату готовности перенесли на сегодня после 11:00 — напоминание приходит в тот же день', async () => {
    const c = newContainer();
    const o = newOrder(c, { readyAt: day(4) });
    await runAt(D);
    expect(shown).toHaveLength(0);
    setNow(D, 13);
    editOrder(o, { readyAt: D });
    await runAt(D, 13, 1);
    expect(titles()).toEqual([READY]);
  });

  it('заказ с новинками: напоминание о готовности напоминает получить образцы (§8)', async () => {
    const c = newContainer();
    newOrder(c, { readyAt: D, novelties: true });
    await runAt(D);
    expect(shown).toHaveLength(1);
    expect(shown[0].body).toMatch(/образц/i);
  });
});

describe('Не напоминают: архив, корзина, удалённое, завершённые заказы', () => {
  // В каждом сценарии есть живая контрольная задача: ноль уведомлений не должен означать сломанный запуск.
  const CONTROL = '900 контейнер — Сделать этикетки';
  function control() {
    const c = newContainer('900 контейнер');
    const o = newOrder(c, { name: 'Контроль' });
    setTaskDue(taskOf(o, 'labels').id, D);
  }

  it('контейнер в архиве — ни задачи, ни готовность; после возврата из архива — снова', async () => {
    control();
    const c = newContainer();
    const o = newOrder(c, { readyAt: D });
    setTaskDue(taskOf(o, 'labels').id, day(-1));
    setArchived(c, true);
    await runAt(D);
    expect(titles()).toEqual([CONTROL]);
    setNow(D, 12);
    setArchived(c, false);
    await runAt(D, 12, 1);
    expect(sorted(titles())).toEqual(sorted([CONTROL, LABELS, '123 контейнер — Посуда']));
  });

  it('контейнер в корзине — ни задачи, ни готовность; после восстановления — снова', async () => {
    control();
    const c = newContainer();
    const o = newOrder(c, { readyAt: D });
    setTaskDue(taskOf(o, 'labels').id, day(-1));
    deleteContainer(c);
    await runAt(D);
    expect(titles()).toEqual([CONTROL]);
    setNow(D, 12);
    restoreItem(trashItems(getState()).find((x) => x.type === 'container' && x.id === c)!);
    await runAt(D, 12, 1);
    expect(sorted(titles())).toEqual(sorted([CONTROL, LABELS, '123 контейнер — Посуда']));
  });

  it('удалённый заказ и удалённая пользовательская задача — без уведомлений', async () => {
    control();
    const c = newContainer();
    const gone = newOrder(c, { name: 'Удалённый', readyAt: D });
    setTaskDue(taskOf(gone, 'labels').id, D);
    deleteOrder(gone);
    const kept = newOrder(c, { name: 'Живой' });
    deleteTask(addCustomTask(kept, 'Удалённая задача', 'extra', D, ''));
    await runAt(D);
    expect(titles()).toEqual([CONTROL]);
  });

  it('завершённый заказ: его невыполненные задачи не напоминают; «Вернуть в работу» — снова напоминают', async () => {
    control();
    const c = newContainer();
    const o = newOrder(c);
    setTaskDue(taskOf(o, 'labels').id, D);
    setOrderStatus(o, 'done'); // «Завершить заказ» в меню заказа доступно и при невыполненных задачах
    await runAt(D);
    expect(titles()).toEqual([CONTROL]);
    setNow(D, 12);
    setOrderStatus(o, 'active');
    await runAt(D, 12, 1);
    expect(titles()).toEqual([CONTROL, LABELS]);
  });

  it('завершённый заказ: напоминание о дате готовности не приходит', async () => {
    control();
    const c = newContainer();
    const o = newOrder(c, { readyAt: D });
    setOrderStatus(o, 'done');
    await runAt(D);
    expect(titles()).toEqual([CONTROL]);
  });
});

describe('Разрешение на уведомления', () => {
  it('без разрешения ничего не показывается и не помечается отправленным; после разрешения — приходит в тот же день', async () => {
    oneTask(D);
    FakeNotification.permission = 'default';
    await runAt(D, 11);
    FakeNotification.permission = 'denied';
    await runAt(D, 12);
    expect(shown).toHaveLength(0);
    FakeNotification.permission = 'granted';
    await runAt(D, 13);
    expect(titles()).toEqual([LABELS]);
  });
});

describe('Доставка и согласованность', () => {
  it('при зарегистрированном service worker (установленное PWA) уведомление идёт через showNotification', async () => {
    const { t } = oneTask(D);
    const showNotification = vi.fn(async () => undefined);
    sw.getRegistration.mockResolvedValue({ showNotification });
    await runAt(D);
    expect(shown).toHaveLength(0);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith(LABELS, expect.objectContaining({ body: 'Срок сегодня', tag: `task:${t.id}` }));
  });

  it('возврат на вкладку после 11:00 (visibilitychange) + отложенный минутный таймер не дублируют уведомления', async () => {
    // Свежие модули: startReminders() срабатывает один раз на модуль, а здесь нужна именно его проводка.
    vi.resetModules();
    const store = await import('../src/store');
    const notify = await import('../src/notify');
    const c = store.addContainer('123', '123 контейнер');
    const o = store.addOrder(c, { ...ORDER }, '');
    for (const key of ['labels', 'pack']) {
      store.setTaskDue(store.getState().tasks.find((t) => t.orderId === o && t.key === key)!.id, D);
    }
    setNow(D, 10, 59);
    notify.startReminders(); // сайт открыт с утра — до 11:00 ничего
    await flush();
    expect(shown).toHaveLength(0);
    setNow(D, 11, 5); // вкладка была в фоне / заморожена (телефон)
    document.dispatchEvent(new Event('visibilitychange')); // вернулись на вкладку → runReminders()
    vi.advanceTimersByTime(60_000); // тут же догоняет минутный setInterval → второй runReminders()
    await flush();
    expect(sorted(titles())).toEqual(sorted([LABELS, '123 контейнер — Согласовать упаковку / логотип / открытку']));
  });

  it('конфликт синхронизации после возврата задачи в работу не отменяет повторное напоминание (§10.3, §20)', async () => {
    const { t } = oneTask(D);
    await runAt(D); // 11:00 — напоминание, отметка «отправлено сегодня»
    setNow(D, 11, 30);
    toggleTask(t.id); // Сделано — эта версия ушла на сервер
    const base: State = JSON.parse(JSON.stringify(getState()));
    // Другое устройство тем временем добавило комментарий и отправило свою версию (отметка «отправлено» у него та же).
    const remote: State = JSON.parse(JSON.stringify(base));
    remote.comments.push({ id: 'remote-comment', targetType: 'order', targetId: base.orders[0].id, text: 'с компьютера', createdAt: Date.now(), editedAt: null });
    setNow(D, 15);
    toggleTask(t.id); // здесь (без связи) вернули в работу
    const { merged } = mergeStates(base, getState(), remote);
    applyRemote(merged);
    expect(taskNow(t.id).done).toBe(false);
    await runAt(D, 15, 30);
    expect(shown).toHaveLength(2); // как без конфликта: возврат в работу → новое напоминание
  });
});

describe('Исправления: догоняющее напоминание о готовности, повтор с оповещением, без дублей', () => {
  const READY = '123 контейнер — Посуда';

  it('дата готовности прошла, пока приложение было закрыто — одно напоминание при первом открытии после 11:00', async () => {
    const c = newContainer();
    newOrder(c, { readyAt: day(-3) });
    await runAt(D, 10);
    expect(shown).toHaveLength(0);
    await runAt(D, 12);
    expect(titles()).toEqual([READY]);
    expect(shown[0].body).toMatch(/готовност/i);
    await runAt(D, 15);
    await runDaily(day(1), day(3));
    expect(shown).toHaveLength(1);
  });

  it('дату готовности перенесли после напоминания — по новой дате напоминание приходит снова', async () => {
    const c = newContainer();
    const o = newOrder(c, { readyAt: D });
    await runAt(D);
    expect(shown).toHaveLength(1);
    setNow(D, 12);
    editOrder(o, { readyAt: day(2) });
    await runDaily(day(1), day(1));
    expect(shown).toHaveLength(1);
    await runAt(day(2));
    expect(titles()).toEqual([READY, READY]);
  });

  it('завершённый заказ не получает и догоняющее напоминание', async () => {
    const c = newContainer();
    const o = newOrder(c, { readyAt: day(-2) });
    setOrderStatus(o, 'done');
    await runAt(D);
    expect(shown).toHaveLength(0);
  });

  it('каждое уведомление — с renotify и своим tag (задача и готовность)', async () => {
    const { t } = oneTask(D);
    const c = getState().containers[0].id;
    newOrder(c, { name: 'Игрушки', readyAt: D });
    await runAt(D);
    expect(shown).toHaveLength(2);
    expect(shown.every((n) => n.renotify === true)).toBe(true);
    expect(shown.map((n) => n.tag).sort()).toEqual([`ready:${getState().orders[1].id}:${D}`, `task:${t.id}`].sort());
  });

  it('одновременные запуски проверки не дублируют уведомления', async () => {
    oneTask(D);
    setNow(D, 11, 5);
    await Promise.all([runReminders(), runReminders(), runReminders()]);
    expect(titles()).toEqual([LABELS]);
  });

  it('ошибка показа одного уведомления не мешает остальным и не помечает его отправленным', async () => {
    const { t } = oneTask(D);
    const c = getState().containers[0].id;
    newOrder(c, { name: 'Игрушки', readyAt: D });
    let fail = true;
    class Flaky extends FakeNotification {
      constructor(title: string, o: Opts = {}) {
        if (fail && o.tag === `task:${t.id}`) throw new TypeError('Illegal constructor');
        super(title, o);
      }
    }
    vi.stubGlobal('Notification', Flaky);
    await runAt(D);
    expect(titles()).toEqual(['123 контейнер — Игрушки']);
    expect(getState().notified[`task:${t.id}`]).not.toBe(D);
    fail = false;
    await runAt(D, 11, 1);
    expect(titles()).toEqual(['123 контейнер — Игрушки', LABELS]);
  });
});

describe('Своё время напоминания у задачи (поле «Время»; без него — 11:00)', () => {
  it('время 09:30 — в 09:30, не раньше', async () => {
    const { t } = oneTask(D);
    setTaskTime(t.id, '09:30');
    await runAt(D, 9, 29, 59);
    expect(shown).toHaveLength(0);
    await runAt(D, 9, 30);
    expect(titles()).toEqual([LABELS]);
    await runAt(D, 11);
    expect(shown).toHaveLength(1);
  });

  it('время 15:00 — в 11:00 ещё нет; после срока — «Просрочено» каждый день в 15:00, не в 11:00', async () => {
    const { t } = oneTask(D);
    setTaskTime(t.id, '15:00');
    await runAt(D, 11);
    await runAt(D, 14, 59);
    expect(shown).toHaveLength(0);
    await runAt(D, 15);
    await runAt(day(1), 11);
    expect(shown.map((n) => n.body)).toEqual(['Срок сегодня']);
    await runAt(day(1), 15, 1);
    await runAt(day(1), 20);
    expect(shown.map((n) => n.body)).toEqual(['Срок сегодня', 'Просрочено']);
  });

  it('время поменяли после напоминания — в тот же день приходит ещё раз, в новое время', async () => {
    const { t } = oneTask(D);
    await runAt(D, 11);
    setNow(D, 12);
    setTaskTime(t.id, '16:00');
    await runAt(D, 12, 1);
    await runAt(D, 15, 59);
    expect(shown).toHaveLength(1);
    await runAt(D, 16);
    expect(shown).toHaveLength(2);
  });

  it('у разных задач — каждая в своё время; готовность заказа — всегда в 11:00', async () => {
    const c = newContainer();
    const o = newOrder(c, { readyAt: D });
    const labels = taskOf(o, 'labels');
    const pack = taskOf(o, 'pack');
    setTaskDue(labels.id, D);
    setTaskDue(pack.id, D);
    setTaskTime(labels.id, '08:00');
    setTaskTime(pack.id, '13:00');
    await runAt(D, 8);
    expect(titles()).toEqual([LABELS]);
    await runAt(D, 11);
    expect(titles()).toEqual([LABELS, '123 контейнер — Посуда']);
    await runAt(D, 13);
    expect(titles()).toEqual([LABELS, '123 контейнер — Посуда', '123 контейнер — Согласовать упаковку / логотип / открытку']);
  });
});

describe('Push на этом устройстве (src/push.ts): сайт не дублирует напоминания сервера', () => {
  const PUSH_ON = JSON.stringify({ endpoint: 'https://push.example/1' });
  afterEach(() => {
    localStorage.removeItem(PUSH_KEY);
    localStorage.removeItem(OFF_KEY);
  });

  it('push включён — сайт уведомлений не показывает и отправленными не помечает (их присылает сервер)', async () => {
    const { t } = oneTask(D);
    newOrder(getState().containers[0].id, { name: 'Игрушки', readyAt: D });
    vi.stubGlobal('PushManager', class {});
    localStorage.setItem(PUSH_KEY, PUSH_ON);
    await runAt(D);
    await runAt(day(1));
    expect(shown).toHaveLength(0);
    expect(getState().notified[`task:${t.id}`]).toBeFalsy(); // '' — сброшено при назначении срока, не «отправлено»
  });

  it('push включён, но в браузере пропало разрешение — сайт тоже не может показывать', async () => {
    oneTask(D);
    vi.stubGlobal('PushManager', class {});
    localStorage.setItem(PUSH_KEY, PUSH_ON);
    FakeNotification.permission = 'denied';
    await runAt(D);
    expect(shown).toHaveLength(0);
  });

  it('подписка на сервере не сохранена (включено, но не подтверждено) — напоминает сам сайт', async () => {
    oneTask(D);
    vi.stubGlobal('PushManager', class {});
    localStorage.setItem(PUSH_KEY, JSON.stringify({ endpoint: null }));
    await runAt(D);
    expect(titles()).toEqual([LABELS]);
  });

  it('браузер без push (отметка от другого браузера не действует) — напоминает сам сайт', async () => {
    oneTask(D);
    localStorage.setItem(PUSH_KEY, PUSH_ON);
    await runAt(D);
    expect(titles()).toEqual([LABELS]);
  });

  it('«Выключить на этом устройстве» — молчит и сайт; включили обратно — напоминает в тот же день', async () => {
    oneTask(D);
    localStorage.setItem(OFF_KEY, '1');
    await runAt(D);
    expect(shown).toHaveLength(0);
    localStorage.removeItem(OFF_KEY);
    await runAt(D, 11, 1);
    expect(titles()).toEqual([LABELS]);
  });
});
