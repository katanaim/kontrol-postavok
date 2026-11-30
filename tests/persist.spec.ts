import 'fake-indexeddb/auto';
import { describe, it, expect, vi } from 'vitest';

describe('хранилище на устройстве (IndexedDB)', () => {
  it('переносит старые данные из localStorage, пишет на диск и читает их после перезапуска', async () => {
    localStorage.setItem('kontrol-postavok:v1', JSON.stringify({ version: 1, containers: [{ id: 'c1' }] }));

    const p1 = await import('../src/persist');
    await p1.initPersist();
    expect(p1.persistMode()).toBe('indexeddb');
    expect(p1.readKey<{ containers: { id: string }[] }>(p1.KEYS.state)?.containers[0].id).toBe('c1');
    expect(localStorage.getItem('kontrol-postavok:v1')).toBeNull();

    p1.writeKey(p1.KEYS.backups, [{ at: 1, reason: 'x' }]);
    p1.writeKey('k-temp', 42);
    p1.removeKey('k-temp');
    await p1.flushPersist();

    // «Перезапуск»: новый экземпляр модуля читает то же самое из IndexedDB.
    vi.resetModules();
    const p2 = await import('../src/persist');
    await p2.initPersist();
    expect(p2.readKey<{ containers: { id: string }[] }>(p2.KEYS.state)?.containers[0].id).toBe('c1');
    expect(p2.readKey<Array<{ reason: string }>>(p2.KEYS.backups)?.[0].reason).toBe('x');
    expect(p2.readKey('k-temp')).toBeNull();
  });

  it('держит большие данные, которые не влезли бы в localStorage Safari', async () => {
    vi.resetModules();
    const p = await import('../src/persist');
    await p.initPersist();
    const big = { blob: 'я'.repeat(6_000_000) }; // ~6 млн символов: больше лимита localStorage
    p.writeKey('big', big);
    await p.flushPersist();
    vi.resetModules();
    const p2 = await import('../src/persist');
    await p2.initPersist();
    expect((p2.readKey<{ blob: string }>('big')?.blob.length)).toBe(6_000_000);
  });
});
