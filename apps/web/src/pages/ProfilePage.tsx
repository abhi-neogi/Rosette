// Your profile: name, email, what you play; your password; signing in with Google.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

import { LEVELS, changePassword, getAuthOptions, googleUrl, unlinkGoogle, updateMe, useMe, type Me } from '../api/account';
import { toast } from '../components/Toaster';
import OptionSwitches from '../components/OptionSwitches';
import './AccountPages.css';

export default function ProfilePage() {
  const me = useMe().data!;
  const qc = useQueryClient();
  const opts = useQuery({ queryKey: ['auth-options'], queryFn: getAuthOptions });
  const [params, setParams] = useSearchParams();
  const set = (u: Me) => qc.setQueryData(['me'], u);

  // back from Google
  useEffect(() => {
    if (params.get('linked')) toast('Google is linked: you can sign in with it now.');
    if (params.get('error')) toast(params.get('error')!);
    if (params.get('linked') || params.get('error')) setParams({}, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="acct">
      <header>
        <div className="eyebrow">Your account</div>
        <h1>Profile</h1>
        <p className="muted">
          Signed in as <b>@{me.username}</b>
          {me.role === 'admin' ? ' (admin)' : ''} · member since {new Date(me.created).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </p>
      </header>
      <div className="acct-grid">
        <AboutYou me={me} onSaved={set} />
        <div className="acct-col">
          <Password me={me} onSaved={set} />
          <section className="card acct-form" aria-labelledby="gH">
            <h2 id="gH">Google</h2>
            {me.google ? (
              <>
                <p className="small">Linked: you can sign in with Google.</p>
                <button
                  className="btn sm"
                  disabled={!me.hasPassword}
                  title={me.hasPassword ? '' : 'Set a password first, or you won’t be able to sign in'}
                  onClick={() => unlinkGoogle().then((u) => (set(u), toast('Google unlinked.')), (e) => toast(e.message))}
                >
                  Unlink Google
                </button>
                {!me.hasPassword && <p className="hint">Set a password first, or you won’t be able to sign in.</p>}
              </>
            ) : opts.data?.google ? (
              <>
                <p className="small">Link your Google account to sign in with it too.</p>
                <a className="btn sm" href={googleUrl('link', '/profile')}>
                  Link Google
                </a>
              </>
            ) : (
              <p className="muted small">Google sign-in isn’t set up on this server.</p>
            )}
          </section>
          <section className="card acct-form" aria-labelledby="optH" id="options">
            <h2 id="optH">Options</h2>
            <OptionSwitches />
          </section>
          {me.features.length > 0 && (
            <section className="card acct-form" aria-labelledby="fH">
              <h2 id="fH">Special features</h2>
              <ul className="small acct-features">
                {me.features.map((f) => (
                  <li key={f}>{f === 'rate_pieces'
                    ? '★ Rate pieces: record a whole piece and have it rated bar by bar'
                    : f === 'learning_mode'
                      ? '⟳ Learning mode: repeat a few bars in one recording and get an analysis of the session'
                      : f}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function AboutYou({ me, onSaved }: { me: Me; onSaved(u: Me): void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  return (
    <form
      className="card acct-form"
      aria-labelledby="aboutH"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? '');
        setBusy(true);
        updateMe({ name: v('name'), email: v('email'), profile: { instrument: v('instrument'), level: v('level'), bio: v('bio'), favourites: v('favourites') } })
          .then((u) => (onSaved(u), setMsg('Saved.')), (err) => setMsg(err.message))
          .finally(() => setBusy(false));
      }}
    >
      <h2 id="aboutH">About you</h2>
      <label>
        Name
        <input name="name" defaultValue={me.name} maxLength={80} autoComplete="name" />
      </label>
      <label>
        Email
        <input name="email" type="email" defaultValue={me.email} maxLength={254} autoComplete="email" />
        <span className="hint">You can sign in with it instead of your username.</span>
      </label>
      <div className="row">
        <label className="grow">
          Instrument
          <input name="instrument" defaultValue={me.profile.instrument ?? 'Classical guitar'} maxLength={60} />
        </label>
        <label>
          Level
          <select name="level" defaultValue={me.profile.level ?? ''}>
            <option value="">—</option>
            {LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        About you
        <textarea name="bio" defaultValue={me.profile.bio ?? ''} maxLength={600} rows={4} placeholder="How long you’ve played, what you’re working towards…" />
      </label>
      <label>
        Favourite pieces or composers
        <input name="favourites" defaultValue={me.profile.favourites ?? ''} maxLength={200} placeholder="e.g. Tárrega, Barrios, Recuerdos de la Alhambra" />
      </label>
      <div className="row">
        <button className="btn primary sm" disabled={busy}>
          Save
        </button>
        <span className="small muted" role="status">
          {msg}
        </span>
      </div>
    </form>
  );
}

function Password({ me, onSaved }: { me: Me; onSaved(u: Me): void }) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card acct-form"
      aria-labelledby="pwH"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const v = (k: string) => String(f.get(k) ?? '');
        if (v('new') !== v('new2')) return setMsg('The two new passwords are different.');
        setBusy(true);
        changePassword(v('current'), v('new'))
          .then(
            (u) => {
              onSaved(u);
              form.reset();
              setMsg('Password changed. You’re signed out on your other devices.');
            },
            (err) => setMsg(err.message),
          )
          .finally(() => setBusy(false));
      }}
    >
      <h2 id="pwH">{me.hasPassword ? 'Change your password' : 'Set a password'}</h2>
      {!me.hasPassword && <p className="small muted">You sign in with Google. A password lets you sign in without it too.</p>}
      {me.hasPassword && (
        <label>
          Current password
          <input name="current" type="password" autoComplete="current-password" required />
        </label>
      )}
      <label>
        New password
        <input name="new" type="password" autoComplete="new-password" required minLength={8} />
      </label>
      <label>
        New password again
        <input name="new2" type="password" autoComplete="new-password" required minLength={8} />
      </label>
      <div className="row">
        <button className="btn sm" disabled={busy}>
          {me.hasPassword ? 'Change password' : 'Set password'}
        </button>
        <span className="small muted" role="status">
          {msg}
        </span>
      </div>
    </form>
  );
}
