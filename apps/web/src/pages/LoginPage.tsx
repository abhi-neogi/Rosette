// Signing in or creating an account: a username (or email) and password, or Google when the server has it set up.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';

import { getAuthOptions, googleUrl, login, register, safeNext } from '../api/account';
import { isApp } from '../api/client';
import ServerBox from '../components/ServerBox';
import './AccountPages.css';

export default function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const opts = useQuery({ queryKey: ['auth-options'], queryFn: getAuthOptions });
  const [mode, setMode] = useState<'in' | 'up'>(params.get('signup') ? 'up' : 'in');
  const [error, setError] = useState(params.get('error') ?? '');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '');
    if (mode === 'up' && v('password') !== v('password2')) return setError('The two passwords are different.');
    setBusy(true);
    setError('');
    try {
      const me =
        mode === 'in'
          ? await login(v('username'), v('password'))
          : await register({ username: v('username'), email: v('email'), password: v('password'), name: v('name') });
      qc.clear();
      qc.setQueryData(['me'], me);
      nav(next, { replace: true });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const signupOff = opts.data && !opts.data.signup;

  return (
    <div className="acct-narrow">
      <div className="eyebrow">Classical guitar practice</div>
      <h1>{mode === 'in' ? 'Sign in to Rosette' : 'Create your account'}</h1>
      {!signupOff && (
        <div className="seg" role="tablist" aria-label="Sign in or create an account">
          <button role="tab" aria-pressed={mode === 'in'} onClick={() => (setMode('in'), setError(''))}>
            Sign in
          </button>
          <button role="tab" aria-pressed={mode === 'up'} onClick={() => (setMode('up'), setError(''))}>
            Create account
          </button>
        </div>
      )}
      <form className="card acct-form" onSubmit={(e) => void submit(e)} key={mode}>
        {mode === 'in' ? (
          <>
            <label>
              Username or email
              <input name="username" autoComplete="username" required autoFocus />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
          </>
        ) : (
          <>
            <label>
              Username
              <input name="username" autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_.\-]+" autoFocus />
              <span className="hint">3–32 letters, numbers, dots, dashes or underscores.</span>
            </label>
            <label>
              Your name <span className="muted">(optional)</span>
              <input name="name" autoComplete="name" maxLength={80} />
            </label>
            <label>
              Email <span className="muted">(optional, to sign in with it)</span>
              <input name="email" type="email" autoComplete="email" maxLength={254} />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="new-password" required minLength={8} />
              <span className="hint">At least 8 characters.</span>
            </label>
            <label>
              Password again
              <input name="password2" type="password" autoComplete="new-password" required minLength={8} />
            </label>
          </>
        )}
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy}>
          {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
        {opts.data?.google && (
          <>
            <div className="acct-or">
              <span>or</span>
            </div>
            <a className="btn google" href={googleUrl('login', next)}>
              <GoogleG /> Continue with Google
            </a>
          </>
        )}
      </form>
      {mode === 'in' && <p className="muted small">Forgot your password? Ask the site’s admin for a new one.</p>}
      {isApp && <ServerBox />}
    </div>
  );
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
