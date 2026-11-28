import { useEffect, useRef, useState } from 'react';
import { Archive, Trash2, ChevronRight, Bell, DatabaseBackup, Cloud, RotateCcw, Download, Upload, KeyRound, LogOut } from 'lucide-react';
import { useStore, trashItems, restoreItem, purgeItem, listBackups, backup, restoreData, getState, wipeLocal, type TrashItem, type State } from '../store';
import { TopBar, Empty, Sheet, ask } from '../ui/kit';
import { supabase, changePassword, authErrorText } from '../cloud';
import { useSyncStatus, syncNow, hasUnsynced, forgetBase, listServerBackups, loadServerBackup, type ServerBackup } from '../sync';
import { ContainerCard } from './Home';
import { notifyPermission, requestNotify, runReminders } from '../notify';
import { fmtDateTime, today } from '../dates';
import { go } from '../router';

export function SettingsScreen() {
  const s = useStore();
  const [perm, setPerm] = useState(notifyPermission());
  const archived = s.containers.filter((c) => c.archived && !c.deletedAt).length;
  const trash = trashItems(s).length;
  const sync = useSyncStatus();
  const [pwOpen, setPwOpen] = useState(false);
  const syncText = sync.kind === 'synced' ? `Сохранено на сервере${sync.at ? ' в ' + new Date(sync.at).toTimeString().slice(0, 5) : ''}`
    : sync.kind === 'syncing' ? 'Сохраняем…'
    : sync.kind === 'offline' ? 'Нет интернета — всё сохранено на устройстве'
    : sync.kind === 'error' ? 'Ошибка — нажмите, чтобы повторить'
    : 'Проверяем…';
  const logout = async () => {
    await syncNow();
    const lost = hasUnsynced();
    const ok = await ask({
      title: 'Выйти на этом устройстве?',
      text: lost
        ? 'Часть изменений ещё не дошла до сервера (нет связи) — при выходе они пропадут. Данные на сервере останутся.'
        : 'Данные удалятся с этого устройства, на сервере всё останется. Чтобы вернуться, понадобится пароль.',
      ok: 'Выйти', danger: true,
    });
    if (!ok) return;
    await supabase.auth.signOut({ scope: 'local' });
    forgetBase();
    wipeLocal();
    location.hash = '/';
  };
  const permText = { granted: 'Включены', denied: 'Запрещены в настройках браузера', default: 'Не включены', unsupported: 'Этот браузер не поддерживает' }[perm];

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

        <section className="section">
          <h2 className="section-title">Уведомления</h2>
          <div className="group">
            <div className="group-row">
              <Bell size={20} className="row-icon" /><span className="row-label">Статус</span><span className="row-value">{permText}</span>
            </div>
            {perm === 'default' && (
              <div className="group-row group-row-note">
                <button className="btn btn-soft sm" onClick={async () => { const p = await requestNotify(); setPerm(p as typeof perm); runReminders(); }}>Включить уведомления</button>
              </div>
            )}
          </div>
          <p className="hint">Напоминания приходят в 11:00 по времени телефона: по каждой задаче со сроком отдельно, по просроченным — каждый день, плюс в день готовности заказа. Работают, пока сайт открыт во вкладке браузера (на компьютере — в Chrome, Edge, Safari; на iPhone в браузере — не поддерживаются).</p>
        </section>

        <section className="section">
          <h2 className="section-title">Синхронизация</h2>
          <div className="group">
            <button className="group-row" onClick={() => void syncNow()}>
              <Cloud size={20} className="row-icon" /><span className="row-label">Статус</span><span className={'row-value sync-' + sync.kind}>{syncText}</span>
            </button>
            <button className="group-row" onClick={() => setPwOpen(true)}>
              <KeyRound size={20} className="row-icon" /><span className="row-label">Сменить пароль</span><ChevronRight size={18} className="chev" />
            </button>
            <button className="group-row" onClick={logout}>
              <LogOut size={20} className="row-icon" /><span className="row-label">Выйти на этом устройстве</span>
            </button>
          </div>
          <p className="hint">Изменения сохраняются на устройстве сразу и уходят на сервер, как только есть интернет. На другом устройстве они появляются при открытии сайта.</p>
        </section>
      </div>
      <PasswordSheet open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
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
    try { await changePassword(pw); onClose(); await ask({ title: 'Пароль изменён', text: 'На других устройствах, где вы уже вошли, вводить его заново не нужно.', ok: 'Понятно', cancel: 'Закрыть' }); }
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
        {list.length === 0 ? <Empty title="Архив пуст" text="Сюда попадают контейнеры, по которым завершены все заказы." /> :
          <div className="stack">{list.map((c) => <ContainerCard key={c.id} s={s} c={c} />)}</div>}
      </div>
    </div>
  );
}

export function TrashScreen() {
  const s = useStore();
  const items = trashItems(s);
  const purge = async (it: TrashItem) => {
    const text = it.type === 'container'
      ? 'Будут безвозвратно удалены контейнер, все его заказы, задачи, комментарии, заметки, транспортные данные и история.'
      : it.type === 'order' ? 'Заказ, его задачи и комментарии будут удалены безвозвратно.' : 'Задача и её комментарии будут удалены безвозвратно.';
    if (await ask({ title: 'Удалить навсегда?', text, ok: 'Удалить навсегда', danger: true })) purgeItem(it);
  };
  return (
    <div className="screen">
      <TopBar backTo="/settings" title="Корзина" />
      <div className="content">
        {items.length === 0 ? <Empty title="Корзина пуста" text="Удалённые контейнеры, заказы и задачи хранятся здесь, пока вы не удалите их окончательно." /> : (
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

export function BackupsScreen() {
  useStore();
  const [list, setList] = useState(listBackups());
  const [server, setServer] = useState<ServerBackup[] | null | 'error'>(null);
  useEffect(() => { listServerBackups().then(setServer).catch(() => setServer('error')); }, []);
  const file = useRef<HTMLInputElement>(null);
  const download = () => {
    const blob = new Blob([JSON.stringify(getState(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `postavki-${today()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const restore = async (data: State, when: string) => {
    if (!data || !Array.isArray(data.containers)) { await ask({ title: 'Файл не подходит', ok: 'Понятно' }); return; }
    if (await ask({ title: 'Восстановить данные?', text: `Текущие данные заменятся копией от ${when}. Перед этим сохраним копию текущего состояния.`, ok: 'Восстановить' })) {
      restoreData(data); setList(listBackups());
    }
  };
  return (
    <div className="screen">
      <TopBar backTo="/settings" title="Резервные копии" />
      <div className="content">
        <p className="hint first">На сервере копия делается каждый день и перед важными действиями (удаление контейнера, окончательное удаление, восстановление) и хранится 30 дней. На устройстве — последние 5 копий. Файл можно скачать для собственного архива.</p>
        <div className="row-gap">
          <button className="btn btn-primary" onClick={download}><Download size={18} /> Скачать файл</button>
          <button className="btn btn-soft" onClick={() => file.current?.click()}><Upload size={18} /> Загрузить файл</button>
          <button className="btn btn-quiet" onClick={() => { backup('Вручную'); setList(listBackups()); }}>Сделать копию</button>
          <input ref={file} type="file" accept="application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f) return;
            try { await restore(JSON.parse(await f.text()), f.name); } catch { await ask({ title: 'Не удалось прочитать файл', ok: 'Понятно' }); }
          }} />
        </div>
        <section className="section">
          <h2 className="section-title">На сервере</h2>
          {server === null ? <p className="muted pad">Загружаем…</p>
            : server === 'error' ? <p className="muted pad">Нет связи с сервером.</p>
            : server.length === 0 ? <p className="muted pad">Первая копия появится сегодня ночью.</p> : (
            <div className="card list">
              {server.map((b) => (
                <div key={b.id} className="list-row">
                  <span className="list-text"><b>{fmtDateTime(new Date(b.created_at).getTime())}</b><span className="muted">{b.reason}</span></span>
                  <button className="btn btn-quiet sm" onClick={async () => {
                    try { await restore(await loadServerBackup(b.id), fmtDateTime(new Date(b.created_at).getTime())); }
                    catch { await ask({ title: 'Не удалось загрузить копию', text: 'Проверьте интернет и попробуйте ещё раз.', ok: 'Понятно' }); }
                  }}>Восстановить</button>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="section">
          <h2 className="section-title">На этом устройстве</h2>
          {list.length === 0 ? <p className="muted pad">Копий пока нет.</p> : (
            <div className="card list">
              {list.map((b) => (
                <div key={b.at} className="list-row">
                  <span className="list-text"><b>{fmtDateTime(b.at)}</b><span className="muted">{b.reason} · контейнеров: {b.data.containers.length}</span></span>
                  <button className="btn btn-quiet sm" onClick={() => restore(b.data, fmtDateTime(b.at))}>Восстановить</button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
