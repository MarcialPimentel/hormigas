import { useEffect, useState, type FormEvent, type RefObject } from 'react';
import { api } from '../api';
import { useGame } from '../game';

export type LoginMode = 'login' | 'register' | 'reset';

/** Sign up, log in or reset a password: the card on the homepage (Home.tsx), which holds the mode so its buttons can switch it. */
export function LoginCard({ mode, setMode, nameRef }: { mode: LoginMode; setMode: (m: LoginMode) => void; nameRef: RefObject<HTMLInputElement | null> }) {
  const { refresh, setLoggedIn } = useGame();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // an error belongs to the form it came from, whichever button switched away from it
  useEffect(() => setError(''), [mode]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/auth/${mode}`, mode === 'reset' ? { username, code, password } : { username, password });
      setLoggedIn(true);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-card">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'on' : ''} onClick={() => setMode('register')}>
          Found a colony
        </button>
        <button role="tab" aria-selected={mode !== 'register'} className={mode !== 'register' ? 'on' : ''} onClick={() => setMode('login')}>
          Return to your colony
        </button>
      </div>
      <form onSubmit={submit}>
        {mode === 'reset' && (
          <p className="hint">Forgot your password? Ask the game’s keeper for a reset code, then pick a new password here.</p>
        )}
        <label>
          Name
          <input ref={nameRef} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+" />
        </label>
        {mode === 'reset' && (
          <label>
            Reset code
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" placeholder="ABCD-2345" required minLength={8} maxLength={12} spellCheck={false} autoCapitalize="characters" />
          </label>
        )}
        <label>
          {mode === 'reset' ? 'New password' : 'Password'}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={8} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn primary wide" disabled={busy}>
          {mode === 'register' ? 'Found my colony' : mode === 'reset' ? 'Set password and log in' : 'Log in'}
        </button>
        {mode !== 'login' && <p className="hint">Names use letters, numbers and underscores. Passwords need 8+ characters.</p>}
        {mode === 'login' && (
          <button type="button" className="btn ghost small wide" onClick={() => setMode('reset')}>
            Forgot your password?
          </button>
        )}
        {mode === 'reset' && (
          <button type="button" className="btn ghost small wide" onClick={() => setMode('login')}>
            Back to log in
          </button>
        )}
      </form>
    </div>
  );
}
