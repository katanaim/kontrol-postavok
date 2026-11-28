import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { supabase, hasStoredSession, ownerExists, createOwner, signIn, authErrorText } from '../cloud';

type Mode = 'checking' | 'setup' | 'login' | 'offline' | 'ready';

export function AuthGate({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>(() => (hasStoredSession() ? 'ready' : 'checking'));

  useEffect(() => {
    if (mode !== 'checking') return;
    let alive = true;
    ownerExists()
      .then((exists) => alive && setMode(exists ? 'login' : 'setup'))
      .catch(() => alive && setMode('offline'));
    return () => { alive = false; };
  }, [mode]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') setMode('checking');
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (mode === 'ready') return <>{children}</>;
  return (
    <div className="auth">
      <div className="auth-box">
        <img className="auth-logo" src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={56} height={56} />
        {mode === 'checking' && <p className="auth-sub">Подключаемся…</p>}
        {mode === 'offline' && (
          <>
            <h1 className="auth-title">Нет связи с сервером</h1>
            <p className="auth-sub">Для первого входа на этом устройстве нужен интернет.</p>
            <button className="btn btn-primary btn-wide" onClick={() => setMode('checking')}>Повторить</button>
          </>
        )}
        {(mode === 'setup' || mode === 'login') && <PasswordForm setup={mode === 'setup'} onDone={() => setMode('ready')} />}
      </div>
    </div>
  );
}

function PasswordForm({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (setup) {
      if (pw.length < 8) { setError('Нужно не меньше 8 символов.'); return; }
      if (pw !== pw2) { setError('Пароли не совпадают.'); return; }
    }
    setBusy(true);
    try {
      if (setup) await createOwner(pw); else await signIn(pw);
      onDone();
    } catch (err) {
      setError(authErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={submit}>
      <h1 className="auth-title">{setup ? 'Придумайте пароль' : 'Контроль поставок'}</h1>
      <p className="auth-sub">
        {setup
          ? 'Он защищает данные, если кто-то найдёт адрес сайта. На каждом устройстве его нужно ввести один раз.'
          : 'Введите пароль. На этом устройстве он больше не понадобится.'}
      </p>
      {/* Подсказка менеджеру паролей, под каким именем сохранить пароль */}
      <input type="text" name="username" autoComplete="username" value="kontrol-postavok" readOnly hidden />
      <div className="pw-field">
        <input className="input" type={show ? 'text' : 'password'} value={pw} onChange={(e) => setPw(e.target.value)}
          placeholder={setup ? 'Пароль, минимум 8 символов' : 'Пароль'} autoComplete={setup ? 'new-password' : 'current-password'} autoFocus />
        <button type="button" className="pw-eye" aria-label={show ? 'Скрыть пароль' : 'Показать пароль'} onClick={() => setShow((v) => !v)}>
          {show ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </div>
      {setup && (
        <input className="input" type={show ? 'text' : 'password'} value={pw2} onChange={(e) => setPw2(e.target.value)}
          placeholder="Повторите пароль" autoComplete="new-password" />
      )}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="btn btn-primary btn-wide" type="submit" disabled={busy || !pw}>
        {busy ? 'Секунду…' : setup ? 'Сохранить и войти' : 'Войти'}
      </button>
      {setup && <p className="auth-hint">Сохраните пароль в заметках или менеджере паролей. Если забудете — его можно сбросить в панели Supabase.</p>}
    </form>
  );
}
