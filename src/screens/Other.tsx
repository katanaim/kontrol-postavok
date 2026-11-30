import { useEffect, useState } from 'react';
import { Archive, Trash2, ChevronRight, Bell, BellOff, DatabaseBackup, Cloud, RotateCcw, KeyRound, LogOut } from 'lucide-react';
import { useStore, getState, trashItems, restoreItem, purgeItem, listBackups, restoreData, type TrashItem, type State } from '../store';
import { TopBar, Empty, Sheet, ask, showToast } from '../ui/kit';
import { changePassword, authErrorText } from '../cloud';
import {
  useSyncStatus, syncNow, waitForSync, hasUnsynced, logout, listServerBackups, queuedBackups, combineBackups, type ServerBackup,
} from '../sync';
import { ContainerCard } from './Home';
import { runReminders } from '../notify';
import { usePushStatus, enablePush, disablePush } from '../push';
import { fmtDateTime, today } from '../dates';
import { go } from '../router';

export function SettingsScreen() {
  const s = useStore();
  const archived = s.containers.filter((c) => c.archived && !c.deletedAt).length;
  const trash = trashItems(s).length;
  const sync = useSyncStatus();
  const [pwOpen, setPwOpen] = useState(false);
  const syncText = sync.kind === 'synced' ? 'Всё сохранено'
    : sync.kind === 'syncing' ? 'Сохраняем…'
    : sync.kind === 'offline' ? 'Нет интернета — сохранится позже'
    : sync.kind === 'error' ? 'Не сохранилось — нажмите'
    : '…';
  const onLogout = async () => {
    await syncNow();
    await waitForSync();
    const ok = await ask({
      title: 'Выйти на этом устройстве?',
      text: hasUnsynced()
        ? 'Не все изменения успели сохраниться — без интернета они пропадут.'
        : 'Чтобы вернуться, понадобится пароль.',
      ok: 'Выйти', danger: true,
    });
    if (ok !== true) return;
    await logout();
    location.hash = '/';
  };

  return (
    <div className="screen">
      <TopBar title="Настройки" large />
      <div className="content">
        <div className="group">
          <button className="group-row" onClick={() => go('/archive')}>
            <Archive size={20} className="row-icon" /><span className="row-label">Архив</span><span className="row-value">{archived || ''}</span><ChevronRight size={18} className="chev" />
          </button>
          <button className="group-row" onClick={() => go('/trash')}>
            <Trash2 size={20} className="row-icon" /><span className="row-label">Корзина</span><span className="row-value">{trash || ''}</span><ChevronRight size={18} className="chev" />
          </button>
          <button className="group-row" onClick={() => go('/backups')}>
            <DatabaseBackup size={20} className="row-icon" /><span className="row-label">Резервные копии</span><ChevronRight size={18} className="chev" />
          </button>
        </div>

        <NotificationsSection />

        <section className="section">
          <h2 className="section-title">Аккаунт</h2>
          <div className="group">
            <button className="group-row" onClick={() => void syncNow()}>
              <Cloud size={20} className="row-icon" /><span className="row-label">Сохранение</span><span className={'row-value sync-' + sync.kind}>{syncText}</span>
            </button>
            <button className="group-row" onClick={() => setPwOpen(true)}>
              <KeyRound size={20} className="row-icon" /><span className="row-label">Сменить пароль</span><ChevronRight size={18} className="chev" />
            </button>
            <button className="group-row" onClick={onLogout}>
              <LogOut size={20} className="row-icon" /><span className="row-label">Выйти на этом устройстве</span>
            </button>
          </div>
        </section>
      </div>
      <PasswordSheet open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}

const IOS_HOME_SCREEN = 'Чтобы получать уведомления на iPhone: Поделиться → На экран «Домой», затем откройте сайт с иконки и включите их здесь.';

/** «Уведомления»: включить / выключить на этом устройстве (push — даже когда сайт закрыт, см. src/push.ts). */
function NotificationsSection() {
  const status = usePushStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (status === 'unsupported') return null;

  const enable = async () => {
    setError('');
    setBusy(true);
    try {
      // Разрешение запрашивается внутри enablePush сразу, ещё в этом нажатии (иначе Safari не покажет запрос).
      const r = await enablePush();
      if (r === 'offline') setError('Нет интернета. Подключитесь и нажмите ещё раз.');
      else if (r === 'error') setError('Не получилось включить. Попробуйте ещё раз.');
      if (r === 'local-on') void runReminders();
    } finally {
      setBusy(false);
    }
  };
  const disable = async () => {
    setError('');
    await disablePush();
  };

  if (status === 'ios-install' || status === 'ios-update') {
    return (
      <section className="section">
        <h2 className="section-title">Уведомления</h2>
        <p className="hint first">{status === 'ios-install' ? IOS_HOME_SCREEN : 'Уведомления на iPhone работают с iOS 16.4. Обновите iOS в настройках телефона.'}</p>
      </section>
    );
  }

  const local = status === 'local-on' || status === 'local-off';
  return (
    <section className="section">
      <h2 className="section-title">Уведомления</h2>
      <div className="group">
        {status === 'on' || status === 'local-on' ? (
          <>
            <div className="group-row">
              <Bell size={20} className="row-icon" /><span className="row-label">Уведомления</span><span className="row-value">Включены</span>
            </div>
            <button className="group-row" onClick={disable}>
              <BellOff size={20} className="row-icon" /><span className="row-label">Выключить на этом устройстве</span>
            </button>
          </>
        ) : status === 'denied' ? (
          <div className="group-row">
            <BellOff size={20} className="row-icon" /><span className="row-label">Уведомления</span><span className="row-value">Выключены в настройках браузера</span>
          </div>
        ) : (
          <button className="group-row" onClick={enable} disabled={busy}>
            <Bell size={20} className="row-icon" /><span className="row-label row-action">Включить уведомления</span>
            {busy && <span className="row-value">Включаем…</span>}
          </button>
        )}
      </div>
      {error && <p className="hint" role="alert">{error}</p>}
      <p className="hint">
        {local ? 'Приходят в выбранное время (по умолчанию в 11:00), пока сайт открыт.' : 'Приходят в выбранное время (по умолчанию в 11:00), даже когда сайт закрыт.'}
      </p>
    </section>
  );
}

function PasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setPw(''); setPw2(''); setError(''); } }, [open]);
  const done = async () => {
    if (pw.length < 8) { setError('Нужно не меньше 8 символов.'); return; }
    if (pw !== pw2) { setError('Пароли не совпадают.'); return; }
    setBusy(true);
    try { await changePassword(pw); onClose(); showToast('Пароль изменён'); }
    catch (e) { setError(authErrorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open={open} title="Новый пароль" onCancel={onClose} onDone={done} doneDisabled={busy || !pw} doneLabel="Сохранить">
      <input type="text" name="username" autoComplete="username" value="kontrol-postavok" readOnly hidden />
      <label className="field">
        <span className="field-label">Новый пароль</span>
        <input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Минимум 8 символов" autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Повторите</span>
        <input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
      </label>
      {error && <p className="auth-error" role="alert">{error}</p>}
    </Sheet>
  );
}

export function ArchiveScreen() {
  const s = useStore();
  const list = s.containers.filter((c) => c.archived && !c.deletedAt).sort((a, b) => a.pos - b.pos);
  return (
    <div className="screen">
      <TopBar backTo="/settings" title="Архив" />
      <div className="content">
        {list.length === 0 ? <Empty title="Архив пуст" /> :
          <div className="stack">{list.map((c) => <ContainerCard key={c.id} s={s} c={c} />)}</div>}
      </div>
    </div>
  );
}

const PURGE_TEXT: Record<string, string> = {
  container: 'Удалятся контейнер, все его заказы, задачи, комментарии, заметки, транспортные данные и история. Вернуть будет нельзя.',
  order: 'Удалятся заказ, его задачи и комментарии. Вернуть будет нельзя.',
  task: 'Удалятся задача и её комментарии. Вернуть будет нельзя.',
  comment: 'Удалится комментарий. Вернуть будет нельзя.',
};

export function TrashScreen() {
  const s = useStore();
  const items = trashItems(s);
  const purge = async (it: TrashItem) => {
    const text = PURGE_TEXT[it.type as string] ?? 'Вернуть будет нельзя.';
    if ((await ask({ title: 'Удалить навсегда?', text, ok: 'Удалить навсегда', danger: true })) === true) purgeItem(it);
  };
  return (
    <div className="screen">
      <TopBar backTo="/settings" title="Корзина" />
      <div className="content">
        {items.length === 0 ? <Empty title="Корзина пуста" /> : (
          <div className="card list">
            {items.map((it) => (
              <div key={it.type + it.id} className="list-row">
                <span className="list-text"><b>{it.title}</b><span className="muted">{it.sub} · удалено {fmtDateTime(it.at)}</span></span>
                <button className="icon-btn" aria-label="Восстановить" title="Восстановить" onClick={() => restoreItem(it)}><RotateCcw size={20} /></button>
                <button className="icon-btn danger" aria-label="Удалить навсегда" title="Удалить навсегда" onClick={() => purge(it)}><Trash2 size={20} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const reasonText = (r: string) => r.replace(' на сервере', '').replace(' (конфликт)', '');

/** Файл с текущими данными — на случай, если понадобится копия вне приложения. */
function downloadCopy() {
  const blob = new Blob([JSON.stringify(getState(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `postavki-${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function BackupsScreen() {
  useStore();
  const [server, setServer] = useState<ServerBackup[] | null | 'error'>(null);
  const reload = () => { listServerBackups().then(setServer).catch(() => setServer('error')); };
  useEffect(reload, []);
  // Один список: копии на сервере и копии, которые есть только на этом устройстве.
  const rows = server === null ? [] : combineBackups(server === 'error' ? [] : server, [...listBackups(), ...queuedBackups()]);

  const restore = async (load: () => Promise<State> | State, when: string) => {
    if ((await ask({ title: `Восстановить копию от ${when}?`, text: 'Текущие данные тоже сохранятся в копиях.', ok: 'Восстановить' })) !== true) return;
    try {
      const data = await load();
      if (!data || !Array.isArray(data.containers)) throw new Error('bad backup');
      restoreData(data);
      showToast('Восстановлено');
      reload();
    } catch {
      await ask({ title: 'Не получилось', text: 'Проверьте интернет и попробуйте ещё раз.', ok: 'Понятно', cancel: 'Закрыть' });
    }
  };

  return (
    <div className="screen">
      <TopBar backTo="/settings" title="Резервные копии" />
      <div className="content">
        <p className="hint first">Копии делаются каждый день и перед удалением. Хранятся 30 дней.</p>
        {server === 'error' && <p className="hint">Нет интернета — показаны не все копии.</p>}
        {server === null ? <p className="muted pad">Загружаем…</p>
          : rows.length === 0 ? <p className="muted pad">Копий пока нет. Первая появится сегодня ночью.</p> : (
          <div className="card list">
            {rows.map((b) => (
              <div key={b.key} className="list-row">
                <span className="list-text"><b>{fmtDateTime(b.at)}</b><span className="muted">{reasonText(b.reason)}</span></span>
                <button className="btn btn-quiet sm" onClick={() => restore(b.load, fmtDateTime(b.at))}>Восстановить</button>
              </div>
            ))}
          </div>
        )}
        <button className="btn btn-quiet btn-wide" style={{ marginTop: 16 }} onClick={downloadCopy}>Скачать копию</button>
      </div>
    </div>
  );
}
