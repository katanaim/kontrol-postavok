import { useEffect } from 'react';
import { Home as HomeIcon, ListChecks, Settings } from 'lucide-react';
import { useRoute, go, type Route } from './router';
import { useStore, dailyBackup } from './store';
import { DialogHost, SavedToast } from './ui/kit';
import { Home } from './screens/Home';
import { ContainerScreen } from './screens/ContainerScreen';
import { OrderScreen } from './screens/OrderScreen';
import { TaskScreen } from './screens/TaskScreen';
import { TasksScreen, centerData, centerCount } from './screens/TasksScreen';
import { TransportScreen } from './screens/TransportScreen';
import { SettingsScreen, ArchiveScreen, TrashScreen, BackupsScreen } from './screens/Other';
import { startReminders } from './notify';
import { startSync } from './sync';
import { AuthGate } from './screens/Auth';
import { useToday } from './ui/useToday';

function screen(r: Route) {
  switch (r.name) {
    case 'home': return <Home />;
    case 'tasks': return <TasksScreen />;
    case 'settings': return <SettingsScreen />;
    case 'archive': return <ArchiveScreen />;
    case 'trash': return <TrashScreen />;
    case 'backups': return <BackupsScreen />;
    case 'container': return <ContainerScreen id={r.id} />;
    case 'transport': return <TransportScreen id={r.id} />;
    case 'order': return <OrderScreen id={r.id} focus={r.focus} />;
    case 'task': return <TaskScreen id={r.id} />;
  }
}

const tabOf = (r: Route) => (r.name === 'tasks' ? 'tasks' : ['settings', 'archive', 'trash', 'backups'].includes(r.name) ? 'settings' : 'home');

export function App() {
  return (
    <>
      <AuthGate><Shell /></AuthGate>
      <DialogHost />
    </>
  );
}

function Shell() {
  const r = useRoute();
  const s = useStore();
  useToday(); // значок пересчитывается в полночь и при возвращении в приложение
  const badge = centerCount(centerData(s));
  const tab = tabOf(r);

  useEffect(() => { dailyBackup(); startReminders(); startSync(); }, []);

  // Нажатие на уведомление, когда окно приложения уже открыто: служебный обработчик просит открыть экран.
  useEffect(() => {
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    if (!sw) return;
    const on = (e: MessageEvent) => {
      const url = (e.data as { type?: string; url?: string } | null)?.type === 'open' ? e.data.url : null;
      if (typeof url === 'string' && url.startsWith('#/')) go(url.slice(1));
    };
    sw.addEventListener('message', on);
    sw.startMessages?.();
    return () => sw.removeEventListener('message', on);
  }, []);

  const tabs = [
    { id: 'home', label: 'Главная', icon: HomeIcon, to: '/' },
    { id: 'tasks', label: 'Задачи', icon: ListChecks, to: '/tasks', badge },
    { id: 'settings', label: 'Настройки', icon: Settings, to: '/settings' },
  ];

  return (
    <div className="app">
      <nav className="nav" aria-label="Разделы">
        <div className="nav-brand">Поставки</div>
        {tabs.map((t) => (
          <button key={t.id} className={'nav-item' + (tab === t.id ? ' is-active' : '')} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.to)}>
            <span className="nav-icon"><t.icon size={24} strokeWidth={tab === t.id ? 2.2 : 1.8} />{!!t.badge && <i className="badge">{t.badge}</i>}</span>
            <span className="nav-label">{t.label}</span>
          </button>
        ))}
      </nav>
      <main className="main" key={r.name + ('id' in r ? r.id : '')}>{screen(r)}</main>
      <SavedToast />
    </div>
  );
}
