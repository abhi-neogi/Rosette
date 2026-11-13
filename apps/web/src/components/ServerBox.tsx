// The phone apps: which Rosette server to talk to (the web app is always served by its own server).

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { apiBase, setServer } from '../api/client';

export default function ServerBox({ open = false }: { open?: boolean }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(apiBase().replace(/^http:\/\//, ''));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setServer(value);
    setBusy(true);
    setNote('');
    try {
      const r = await fetch(apiBase() + '/api/health');
      if (!r.ok) throw new Error();
      setNote('Connected.');
      await qc.invalidateQueries();
    } catch {
      setNote(`No Rosette server answered at ${apiBase()}.`);
    }
    setBusy(false);
  };
  return (
    <details className="card server-box" open={open || !apiBase()}>
      <summary className="small">
        Server: <span className="mono">{apiBase() || 'not set'}</span>
      </summary>
      <form onSubmit={(e) => void save(e)} className="row">
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="192.168.1.3:8787"
          aria-label="Server address"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
        />
        <button className="btn sm" disabled={busy}>
          {busy ? 'Checking…' : 'Connect'}
        </button>
      </form>
      <p className="hint small muted">
        The address of the computer running Rosette (<span className="mono">pnpm dev:lan</span>), on the same Wi-Fi as this phone.
      </p>
      {note && (
        <p className="small" role="status">
          {note}
        </p>
      )}
    </details>
  );
}
