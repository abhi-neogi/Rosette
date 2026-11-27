// Accounts (admins): everyone who uses this Rosette, how much they use it, and looking after their accounts:
// admin or not, special features, turning an account off, a one-time password, removing an account.

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { adminDelete, adminResetPassword, adminUpdate, listUsers, useMe, type AdminUser, type Feature } from '../api/account';
import OptionSwitches from '../components/OptionSwitches';
import { toast } from '../components/Toaster';
import './AccountPages.css';

const when = (t: number | null) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'never');

export default function AdminPage() {
  const me = useMe().data!;
  const q = useQuery({ queryKey: ['admin-users'], queryFn: listUsers });
  const [filter, setFilter] = useState('');
  const users = (q.data?.users ?? []).filter((u) => !filter || (u.username + ' ' + u.name + ' ' + u.email).toLowerCase().includes(filter.toLowerCase()));
  const refresh = () => void q.refetch();
  return (
    <div className="acct">
      <header>
        <div className="eyebrow">Admin</div>
        <h1>Accounts</h1>
        <p className="muted">Everyone who uses this Rosette. Removing an account keeps its pieces, practice log and recordings.</p>
      </header>
      <section className="card acct-form adm-options" aria-labelledby="admOptH">
        <h2 id="admOptH">Options for everyone</h2>
        <p className="muted small">Turned off here, an option is off for every account; each person can also turn it off for themselves.</p>
        <OptionSwitches site />
      </section>
      <div className="row adm-tools">
        <input type="search" placeholder="Find by name, username or email" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find an account" />
        <span className="muted small">{q.data ? `${q.data.users.length} accounts` : ''}</span>
      </div>
      {q.isLoading && <p className="muted">Loading…</p>}
      {q.isError && <p className="error">{(q.error as Error).message}</p>}
      <div className="adm-list">
        {users.map((u) => (
          <UserCard key={u.id} u={u} self={u.id === me.id} features={q.data!.features} onChanged={refresh} />
        ))}
      </div>
    </div>
  );
}

function UserCard({ u, self, features, onChanged }: { u: AdminUser; self: boolean; features: Record<string, Feature>; onChanged(): void }) {
  const [temp, setTemp] = useState('');
  const [sure, setSure] = useState(false);
  const act = (p: Promise<unknown>, done?: string) => p.then(() => (onChanged(), done && toast(done)), (e) => toast(e.message));
  return (
    <article className={'card adm-user' + (u.disabled ? ' off' : '')} aria-label={u.username}>
      <div className="adm-who">
        <span className="avatar sm" aria-hidden="true">
          {(u.name || u.username).slice(0, 1).toUpperCase()}
        </span>
        <div>
          <b>{u.name}</b> <span className="muted">@{u.username}</span>
          {u.role === 'admin' && <span className="tag">admin</span>}
          {u.disabled && <span className="tag bad">turned off</span>}
          {self && <span className="tag">you</span>}
          <div className="muted small">
            {[u.email, u.google ? 'Google' : '', u.hasPassword ? 'password' : '', 'joined ' + when(u.created), 'last sign-in ' + when(u.lastLogin)].filter(Boolean).join(' · ')}
          </div>
          <div className="small adm-use">
            {u.pieces} pieces · {u.minutes} min practised · {u.recordings} recordings
          </div>
        </div>
      </div>
      <div className="adm-acts">
        <label className="small">
          Role{' '}
          <select value={u.role} disabled={self} onChange={(e) => void act(adminUpdate(u.id, { role: e.target.value }), `${u.username} is now ${e.target.value === 'admin' ? 'an admin' : 'a user'}.`)}>
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        {Object.entries(features).map(([k, f]) => {
          const byRole = f.roles.includes(u.role);
          return (
            <label key={k} className="check small" title={f.about}>
              <input
                type="checkbox"
                checked={byRole || u.grants.includes(k)}
                disabled={byRole}
                onChange={(e) => void act(adminUpdate(u.id, { grants: e.target.checked ? [...u.grants, k] : u.grants.filter((g) => g !== k) }))}
              />{' '}
              {f.name}
              {byRole ? ' (as admin)' : ''}
            </label>
          );
        })}
        {!self && (
          <>
            <button className="btn sm" onClick={() => void act(adminUpdate(u.id, { disabled: !u.disabled }), u.disabled ? `${u.username} can sign in again.` : `${u.username} is turned off and signed out.`)}>
              {u.disabled ? 'Turn on' : 'Turn off'}
            </button>
            <button className="btn sm" onClick={() => adminResetPassword(u.id).then((r) => setTemp(r.password), (e) => toast(e.message))}>
              New password
            </button>
            <button
              className={'btn sm danger'}
              onClick={() => {
                if (!sure) {
                  setSure(true);
                  setTimeout(() => setSure(false), 4000);
                  return;
                }
                void act(adminDelete(u.id), `Removed ${u.username}. Their data is kept.`);
              }}
            >
              {sure ? 'Remove? Click again' : 'Remove'}
            </button>
          </>
        )}
      </div>
      {temp && (
        <p className="adm-temp small" role="status">
          One-time password for <b>@{u.username}</b>: <code>{temp}</code>{' '}
          <button className="btn sm" onClick={() => void navigator.clipboard?.writeText(temp).then(() => toast('Copied.'))}>
            Copy
          </button>{' '}
          Pass it on privately; they can change it on their Profile page. Their other sign-ins have ended.
        </p>
      )}
    </article>
  );
}
