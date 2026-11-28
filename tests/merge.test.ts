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
console.log('passed', n);
