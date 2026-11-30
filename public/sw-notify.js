/* Подключается в служебный обработчик (sw.js) через workbox.importScripts. */

/* Push с сервера (supabase/functions/send-reminders): показать напоминание, даже когда сайт закрыт.
 * Данные: { title, body, tag, url }. Уведомление показывается всегда — Safari отзывает подписку
 * у сайтов, которые получают push «молча». */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
  }
  if (!data || typeof data !== 'object') data = {};
  const str = (v) => (typeof v === 'string' ? v : '');
  const tag = str(data.tag);
  const options = {
    body: str(data.body),
    icon: new URL('icon-192.png', self.registration.scope).href,
    data: { url: str(data.url) || '#/' },
  };
  if (tag) {
    options.tag = tag;
    options.renotify = true; // ежедневное «Просрочено» с тем же tag снова оповещает, а не тихо заменяет вчерашнее
  }
  event.waitUntil(self.registration.showNotification(str(data.title) || 'Контроль поставок', options));
});

/* Нажатие на напоминание: закрыть его и открыть нужный экран приложения.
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
