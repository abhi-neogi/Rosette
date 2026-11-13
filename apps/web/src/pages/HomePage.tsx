import { useQuery } from '@tanstack/react-query';

import { getHealth } from '../api/client';

export default function HomePage() {
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth });
  return (
    <section className="card">
      <h1>Rosette</h1>
      <p>Turn sheet music into playable classical guitar tab.</p>
      {health.isPending && <p className="muted small">Checking the server…</p>}
      {health.isError && <p className="error small">The server isn't reachable. Start it with “pnpm dev”.</p>}
      {health.data && (
        <p className="muted small">
          Server {health.data.version} · database {health.data.database ? 'ok' : 'down'} · storage{' '}
          {health.data.storage ? 'ok' : 'down'} · reading PDFs {health.data.audiveris ? 'available' : 'not set up'}
        </p>
      )}
    </section>
  );
}
