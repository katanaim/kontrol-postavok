/* Подключается в служебный обработчик (sw.js) через workbox.importScripts.
 * Нажатие на напоминание: закрыть его и открыть нужный экран приложения.
 * data.url — адрес экрана вида '#/t/<id>' или '#/o/<id>', считается от области приложения (с учётом /kontrol-postavok/). */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const scope = self.registration.scope;
  const target = new URL(typeof data.url === 'string' ? data.url : '', scope).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find((c) => c.url.startsWith(scope));
    if (client) {
      try { await client.focus(); } catch (e) { /* окно не удалось вывести вперёд */ }
      try {
        if ('navigate' in client) { await client.navigate(target); return; }
      } catch (e) { /* окно не под управлением этого обработчика — попросим само */ }
      client.postMessage({ type: 'open', url: typeof data.url === 'string' ? data.url : '#/' });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
