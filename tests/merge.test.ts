import assert from 'node:assert/strict';
import { mergeStates, stable } from '../src/merge.ts';

const empty = () => ({ version: 1, containers: [], orders: [], tasks: [], comments: [], transportHistory: [], notified: {}, lastBackup: null }) as any;
const task = (id: string, extra: any = {}) => ({ id, orderId: 'o1', title: 'T' + id, done: false, history: [], ...extra });
const reorder = (o: any) => Object.fromEntries(Object.entries(o).reverse());
const titles = (s: any) => s.tasks.map((t: any) => t.id + ':' + t.title + ':' + t.done).sort();
let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log('ok', name); };

const base = { ...empty(), tasks: [task('a'), task('b'), task('c')] };

t('новое устройство получает данные с сервера', () => {
  const r = mergeStates(null, empty(), base);
  assert.equal(r.conflicts, 0); assert.deepEqual(titles(r.merged), titles(base));
});
t('изменено только здесь — остаётся', () => {
  const local = { ...base, tasks: [task('a', { done: true }), task('b'), task('c')] };
  const r = mergeStates(base, local, base);
  assert.equal(r.conflicts, 0); assert.ok(titles(r.merged).includes('a:Ta:true'));
});
t('изменено только там — приходит', () => {
  const remote = { ...base, tasks: [task('a'), task('b', { title: 'New' }), task('c')] };
  const r = mergeStates(base, base, remote);
  assert.equal(r.conflicts, 0); assert.ok(titles(r.merged).includes('b:New:false'));
});
t('разные задачи на двух устройствах — обе правки сохраняются', () => {
  const local = { ...base, tasks: [task('a', { done: true }), task('b'), task('c')] };
  const remote = { ...base, tasks: [task('a'), task('b'), task('c', { title: 'C2' })] };
  const r = mergeStates(base, local, remote);
  assert.equal(r.conflicts, 0);
  assert.deepEqual(titles(r.merged), ['a:Ta:true', 'b:Tb:false', 'c:C2:false']);
});
t('одна задача на обоих — побеждает это устройство, конфликт засчитан', () => {
  const local = { ...base, tasks: [task('a', { title: 'Mine' }), task('b'), task('c')] };
  const remote = { ...base, tasks: [task('a', { title: 'Theirs' }), task('b'), task('c')] };
  const r = mergeStates(base, local, remote);
  assert.equal(r.conflicts, 1); assert.ok(titles(r.merged).includes('a:Mine:false'));
});
t('другой порядок полей из базы — не конфликт', () => {
  const remote = { ...base, tasks: base.tasks.map(reorder) };
  const local = { ...base, tasks: [task('a', { done: true }), task('b'), task('c')] };
  const r = mergeStates(base, local, remote);
  assert.equal(r.conflicts, 0); assert.ok(titles(r.merged).includes('a:Ta:true'));
  assert.equal(stable({ x: 1, y: { b: 2, a: 1 } }), stable({ y: { a: 1, b: 2 }, x: 1 }));
});
t('новые объекты с обеих сторон — оба есть', () => {
  const r = mergeStates(base, { ...base, tasks: [...base.tasks, task('L')] }, { ...base, tasks: [...base.tasks, task('R')] });
  assert.equal(r.conflicts, 0); assert.equal(r.merged.tasks.length, 5);
});
t('удалено навсегда там, здесь не трогали — удаляется', () => {
  const r = mergeStates(base, base, { ...base, tasks: [task('a'), task('b')] });
  assert.equal(r.merged.tasks.length, 2);
});
t('удалено там, но здесь изменено — не теряется', () => {
  const local = { ...base, tasks: [task('a'), task('b'), task('c', { done: true })] };
  const r = mergeStates(base, local, { ...base, tasks: [task('a'), task('b')] });
  assert.equal(r.conflicts, 1); assert.ok(titles(r.merged).includes('c:Tc:true'));
});
t('отметки уведомлений объединяются по последней дате', () => {
  const r = mergeStates(base, { ...base, notified: { x: '2026-11-27', y: '2026-11-28' } }, { ...base, notified: { x: '2026-11-28', z: '2026-11-01' } });
  assert.deepEqual(r.merged.notified, { x: '2026-11-28', y: '2026-11-28', z: '2026-11-01' });
});

// ---------- Слияние по полям ----------

t('одна задача, разные поля (здесь — статус, там — срок): обе правки, без конфликта', () => {
  const local = { ...base, tasks: [task('a', { done: true, doneAt: 100, history: [{ at: 100, from: false, to: true }] }), task('b'), task('c')] };
  const remote = { ...base, tasks: [task('a', { due: '2026-12-10' }), task('b'), task('c')] };
  const r = mergeStates(base, local, remote);
  assert.equal(r.conflicts, 0);
  const a = r.merged.tasks.find((x: any) => x.id === 'a');
  assert.equal(a.done, true); assert.equal(a.doneAt, 100); assert.equal(a.due, '2026-12-10');
  assert.deepEqual(a.history, [{ at: 100, from: false, to: true }]);
});
t('одно и то же поле по-разному — конфликт, остаётся это устройство; остальные поля сливаются', () => {
  const local = { ...base, tasks: [task('a', { title: 'Mine', note: 'n' }), task('b'), task('c')] };
  const remote = { ...base, tasks: [task('a', { title: 'Theirs', due: '2026-12-01' }), task('b'), task('c')] };
  const r = mergeStates(base, local, remote);
  assert.equal(r.conflicts, 1);
  const a = r.merged.tasks.find((x: any) => x.id === 'a');
  assert.equal(a.title, 'Mine'); assert.equal(a.note, 'n'); assert.equal(a.due, '2026-12-01');
});
t('одинаковая правка с обеих сторон — не конфликт', () => {
  const local = { ...base, tasks: [task('a', { title: 'Same' }), task('b'), task('c')] };
  const remote = { ...base, tasks: [task('a', { title: 'Same', due: '2026-12-01' }), task('b'), task('c')] };
  const r = mergeStates(base, local, remote);
  assert.equal(r.conflicts, 0);
  assert.equal(r.merged.tasks.find((x: any) => x.id === 'a').due, '2026-12-01');
});
t('история статуса: записи обеих сторон объединяются без повторов, по времени', () => {
  const h0 = { at: 50, from: false, to: true }, h00 = { at: 60, from: true, to: false };
  const b2 = { ...base, tasks: [task('a', { history: [h0, h00] }), task('b'), task('c')] };
  const local = { ...b2, tasks: [task('a', { done: true, doneAt: 300, history: [h0, h00, { at: 300, from: false, to: true }] }), task('b'), task('c')] };
  const remote = { ...b2, tasks: [task('a', { done: true, doneAt: 200, history: [h0, h00, { at: 200, from: false, to: true }] }), task('b'), task('c')] };
  const r = mergeStates(b2, local, remote);
  const a = r.merged.tasks.find((x: any) => x.id === 'a');
  assert.deepEqual(a.history.map((h: any) => h.at), [50, 60, 200, 300]);
  assert.equal(a.done, true);
  assert.equal(a.doneAt, 300); // время отметки разное — остаётся это устройство (и это конфликт)
  assert.equal(r.conflicts, 1);
});
t('транспорт: разные поля на разных устройствах сливаются; порядок контейнеров и ETA — тоже', () => {
  const tr = { etd: null, eta: null, loadDate: null, freight: { amount: null, cur: 'USD' }, rail: { amount: null, cur: 'RUB' } };
  const c = (id: string, pos: number, transport: any = tr) => ({ id, name: id, pos, transport, deletedAt: null, archived: false });
  const b2 = { ...empty(), containers: [c('x', 1), c('y', 2)] };
  const local = { ...b2, containers: [c('x', 2, { ...tr, eta: '2026-12-20' }), c('y', 1)] };
  const remote = { ...b2, containers: [c('x', 1, { ...tr, freight: { amount: 3200, cur: 'USD' } }), c('y', 2, { ...tr, etd: '2026-12-01' })] };
  const r = mergeStates(b2, local, remote);
  assert.equal(r.conflicts, 0);
  const x = r.merged.containers.find((v: any) => v.id === 'x');
  const y = r.merged.containers.find((v: any) => v.id === 'y');
  assert.deepEqual([x.pos, y.pos], [2, 1]);
  assert.equal(x.transport.eta, '2026-12-20');
  assert.deepEqual(x.transport.freight, { amount: 3200, cur: 'USD' });
  assert.equal(y.transport.etd, '2026-12-01');
});
t('транспорт: одно поле по-разному — конфликт, значение этого устройства целиком', () => {
  const tr = { etd: null, eta: null, loadDate: null, freight: { amount: null, cur: 'USD' }, rail: { amount: null, cur: 'RUB' } };
  const c = (transport: any) => ({ id: 'x', name: 'x', pos: 1, transport, deletedAt: null, archived: false });
  const b2 = { ...empty(), containers: [c(tr)] };
  const r = mergeStates(b2, { ...b2, containers: [c({ ...tr, freight: { amount: 100, cur: 'USD' } })] }, { ...b2, containers: [c({ ...tr, freight: { amount: 900, cur: 'CNY' } })] });
  assert.equal(r.conflicts, 1);
  assert.deepEqual(r.merged.containers[0].transport.freight, { amount: 100, cur: 'USD' });
});

// ---------- Отметки уведомлений: возврат задачи в работу ----------

t('возврат в работу здесь (отметка «») важнее старой даты с сервера', () => {
  const b2 = { ...base, notified: { 'task:a': '2026-12-01' } };
  const local = { ...b2, notified: { 'task:a': '' } };
  const remote = { ...b2, notified: { 'task:a': '2026-12-01', 'task:b': '2026-12-01' } };
  const r = mergeStates(b2, local, remote);
  assert.deepEqual(r.merged.notified, { 'task:a': '', 'task:b': '2026-12-01' });
});
t('отметка изменена с обеих сторон: «» побеждает; иначе — более поздняя дата', () => {
  const b2 = { ...base, notified: { k: '2026-11-29', m: '2026-11-29' } };
  const r = mergeStates(b2, { ...b2, notified: { k: '', m: '2026-11-30' } }, { ...b2, notified: { k: '2026-11-30', m: '2026-12-01' } });
  assert.deepEqual(r.merged.notified, { k: '', m: '2026-12-01' });
  const r2 = mergeStates(b2, { ...b2, notified: { k: '2026-11-30', m: '2026-11-29' } }, { ...b2, notified: { k: '', m: '2026-11-29' } });
  assert.equal(r2.merged.notified.k, '');
});

// ---------- Целостность: без «сирот» ----------

const tr0 = { etd: null, eta: null, loadDate: null, freight: { amount: null, cur: 'USD' }, rail: { amount: null, cur: 'RUB' } };
const C = (id: string, extra: any = {}) => ({ id, name: id, pos: 1, archived: false, deletedAt: null, transport: tr0, ...extra });
const O = (id: string, containerId: string, extra: any = {}) => ({ id, containerId, name: id, status: 'active', deletedAt: null, ...extra });
const T = (id: string, orderId: string, extra: any = {}) => ({ id, orderId, title: id, done: false, history: [], deletedAt: null, ...extra });
const CM = (id: string, targetType: string, targetId: string) => ({ id, targetType, targetId, text: id, createdAt: 1, editedAt: null });
const full = () => ({
  ...empty(),
  containers: [C('c1'), C('c2')],
  orders: [O('o1', 'c1'), O('o2', 'c1'), O('o3', 'c2')],
  tasks: [T('t1', 'o1'), T('t2', 'o1'), T('t3', 'o2'), T('t4', 'o3')],
  comments: [CM('m1', 'order', 'o1'), CM('m2', 'task', 't2'), CM('m3', 'container', 'c1')],
  transportHistory: [{ id: 'h1', containerId: 'c1', field: 'eta', from: '—', to: '2026-12-01', at: 1 }],
});
/** Как purgeItem для контейнера: контейнер, его заказы, задачи, комментарии и история транспорта. */
function purgeContainer(s: any, id: string) {
  const orderIds = s.orders.filter((o: any) => o.containerId === id).map((o: any) => o.id);
  const taskIds = s.tasks.filter((x: any) => orderIds.includes(x.orderId)).map((x: any) => x.id);
  const gone = new Set([id, ...orderIds, ...taskIds]);
  return {
    ...s,
    containers: s.containers.filter((c: any) => c.id !== id),
    orders: s.orders.filter((o: any) => !gone.has(o.id)),
    tasks: s.tasks.filter((x: any) => !gone.has(x.id)),
    comments: s.comments.filter((c: any) => !gone.has(c.targetId)),
    transportHistory: s.transportHistory.filter((h: any) => h.containerId !== id),
  };
}
function orphans(s: any) {
  const has = (coll: string, id: string) => s[coll].some((x: any) => x.id === id);
  const out: string[] = [];
  for (const o of s.orders) if (!has('containers', o.containerId)) out.push(o.id);
  for (const x of s.tasks) if (!has('orders', x.orderId)) out.push(x.id);
  for (const h of s.transportHistory) if (!has('containers', h.containerId)) out.push(h.id);
  for (const c of s.comments) if (!has(c.targetType + 's', c.targetId)) out.push(c.id);
  return out;
}
const ids = (s: any, coll: string) => s[coll].map((x: any) => x.id).sort();

t('там контейнер удалили навсегда, здесь в нём отметили задачу — контейнер возвращается целиком, конфликт засчитан', () => {
  const b0 = full();
  const local = { ...b0, tasks: b0.tasks.map((x: any) => (x.id === 't1' ? { ...x, done: true } : x)) };
  const remote = purgeContainer(b0, 'c1');
  const r = mergeStates(b0, local, remote);
  assert.ok(r.conflicts >= 1);
  assert.deepEqual(orphans(r.merged), []);
  assert.deepEqual(ids(r.merged, 'containers'), ['c1', 'c2']);
  assert.deepEqual(ids(r.merged, 'orders'), ['o1', 'o2', 'o3']);
  assert.deepEqual(ids(r.merged, 'tasks'), ['t1', 't2', 't3', 't4']);
  assert.deepEqual(ids(r.merged, 'comments'), ['m1', 'm2', 'm3']);
  assert.deepEqual(ids(r.merged, 'transportHistory'), ['h1']);
  assert.equal(r.merged.tasks.find((x: any) => x.id === 't1').done, true);
});
t('здесь контейнер восстановили из корзины, там его удалили навсегда — остаётся со всем содержимым', () => {
  const b0 = { ...full(), containers: [C('c1', { deletedAt: 5 }), C('c2')] };
  const local = { ...b0, containers: [C('c1'), C('c2')] };
  const remote = purgeContainer(b0, 'c1');
  const r = mergeStates(b0, local, remote);
  assert.equal(r.conflicts, 1);
  assert.deepEqual(orphans(r.merged), []);
  assert.equal(r.merged.containers.find((c: any) => c.id === 'c1').deletedAt, null);
  assert.deepEqual(ids(r.merged, 'tasks'), ['t1', 't2', 't3', 't4']);
  assert.deepEqual(ids(r.merged, 'comments'), ['m1', 'm2', 'm3']);
});
t('здесь контейнер удалили навсегда, там его восстановили — возвращается со всем содержимым с сервера', () => {
  const b0 = { ...full(), containers: [C('c1', { deletedAt: 5 }), C('c2')] };
  const local = purgeContainer(b0, 'c1');
  const remote = { ...b0, containers: [C('c1'), C('c2')] };
  const r = mergeStates(b0, local, remote);
  assert.equal(r.conflicts, 1);
  assert.deepEqual(orphans(r.merged), []);
  assert.deepEqual(ids(r.merged, 'orders'), ['o1', 'o2', 'o3']);
  assert.deepEqual(ids(r.merged, 'tasks'), ['t1', 't2', 't3', 't4']);
  assert.deepEqual(ids(r.merged, 'transportHistory'), ['h1']);
});
t('там удалили заказ навсегда, здесь добавили комментарий к его задаче — заказ возвращается из этого устройства', () => {
  const b0 = full();
  const local = { ...b0, comments: [...b0.comments, CM('new', 'task', 't1')] };
  const remote = { ...b0, orders: b0.orders.filter((o: any) => o.id !== 'o1'), tasks: b0.tasks.filter((x: any) => x.orderId !== 'o1'), comments: b0.comments.filter((c: any) => !['o1', 't1', 't2'].includes(c.targetId)) };
  const r = mergeStates(b0, local, remote);
  assert.ok(r.conflicts >= 1);
  assert.deepEqual(orphans(r.merged), []);
  assert.deepEqual(ids(r.merged, 'orders'), ['o1', 'o2', 'o3']);
  assert.deepEqual(ids(r.merged, 'tasks'), ['t1', 't2', 't3', 't4']);
  assert.ok(ids(r.merged, 'comments').includes('new'));
});
t('удалённое навсегда по отдельности не воскресает: здесь удалили задачу, там переименовали контейнер', () => {
  const b0 = full();
  const local = { ...b0, tasks: b0.tasks.filter((x: any) => x.id !== 't2'), comments: b0.comments.filter((c: any) => c.targetId !== 't2') };
  const remote = { ...b0, containers: [C('c1', { name: 'Новое имя' }), C('c2')] };
  const r = mergeStates(b0, local, remote);
  assert.equal(r.conflicts, 0);
  assert.deepEqual(ids(r.merged, 'tasks'), ['t1', 't3', 't4']);
  assert.deepEqual(ids(r.merged, 'comments'), ['m1', 'm3']);
  assert.equal(r.merged.containers.find((c: any) => c.id === 'c1').name, 'Новое имя');
});
t('удалённый навсегда контейнер без правок с другой стороны — удаляется вместе со всем', () => {
  const b0 = full();
  const r = mergeStates(b0, b0, purgeContainer(b0, 'c1'));
  assert.equal(r.conflicts, 0);
  assert.deepEqual(ids(r.merged, 'containers'), ['c2']);
  assert.deepEqual(ids(r.merged, 'tasks'), ['t4']);
  assert.deepEqual(orphans(r.merged), []);
});
t('слияние не меняет входные данные', () => {
  const b0 = full();
  const local = { ...b0, tasks: b0.tasks.map((x: any) => (x.id === 't1' ? { ...x, done: true } : x)) };
  const remote = purgeContainer(b0, 'c1');
  const snap = [stable(b0), stable(local), stable(remote)];
  mergeStates(b0, local, remote);
  assert.deepEqual([stable(b0), stable(local), stable(remote)], snap);
});
console.log('passed', n);
