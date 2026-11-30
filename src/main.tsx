import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import './styles.css';
import { initPersist, flushPersist } from './persist';
import { registerSW } from 'virtual:pwa-register';

// Новая версия сайта ставится, только когда страница скрыта (свернули приложение, переключились) и в ней
// нет недописанного: открытой формы, окна подтверждения или набранного текста. Иначе ждём следующего раза;
// при полном закрытии приложения новая версия включится сама.
let updateReady = false;
const updateSW = registerSW({ immediate: true, onNeedRefresh: () => { updateReady = true; } });

function hasUnsavedInput() {
  if (document.querySelector('.sheet, .dialog')) return true;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) return true;
  // Недописанный комментарий (поле названия задачи сохраняется само и не в счёт).
  return [...document.querySelectorAll('.composer textarea, .comment-edit textarea')].some((t) => (t as HTMLTextAreaElement).value.trim() !== '');
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'hidden' || !updateReady || hasUnsavedInput()) return;
  await flushPersist(); // все изменения уже на диске
  if (document.visibilityState === 'hidden') void updateSW(true);
});

async function boot() {
  // Сначала — данные с устройства (IndexedDB, перенос со старого localStorage), и только потом модули
  // приложения: хранилище читает сохранённое состояние при загрузке модуля.
  await initPersist();
  const { App } = await import('./App');
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void boot();
