import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { getHealth } from '../api/client';
import { ACCEPT, listPieces, uploadPiece, type Piece } from '../api/pieces';
import './HomePage.css';

export default function HomePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth });
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const upload = useMutation({
    mutationFn: uploadPiece,
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['pieces'] });
      navigate(`/pieces/${p.id}`);
    },
  });

  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) upload.mutate(f);
  };

  return (
    <>
      <section
        className={'card drop' + (dragging ? ' over' : '')}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files);
        }}
      >
        <h1>Sheet music to guitar tab</h1>
        <p>
          Add a PDF or photo of classical guitar music, or a MusicXML file. Rosette reads it, works out a comfortable
          fingering and plays it back.
        </p>
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => pick(e.target.files)} />
        <button className="btn primary" disabled={upload.isPending} onClick={() => input.current?.click()}>
          {upload.isPending ? 'Uploading…' : 'Choose a file'}
        </button>
        <span className="muted small hide-touch"> or drop it here</span>
        {upload.isError && <p className="error small">{upload.error.message}</p>}
        {health.data && !health.data.audiveris && (
          <p className="muted small">
            Reading PDFs and photos isn't set up on this server (Audiveris is missing). MusicXML files work.
          </p>
        )}
      </section>

      <section className="pieces">
        <h2>Your pieces</h2>
        {pieces.isPending && <p className="muted">Loading…</p>}
        {pieces.isError && <p className="error">Couldn't load your pieces: {pieces.error.message}</p>}
        {pieces.data?.length === 0 && <p className="muted">Nothing yet. Add a piece above.</p>}
        <ul>
          {pieces.data?.map((p) => (
            <li key={p.id}>
              <Link to={`/pieces/${p.id}`}>
                <span className="t">{p.title}</span>
                <span className="muted small">{subtitle(p)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function subtitle(p: Piece) {
  if (p.status === 'reading') return 'Reading the score…';
  if (p.status === 'failed') return "Couldn't be read";
  return [p.composer, p.fromOmr ? 'from ' + p.originalName : 'MusicXML'].filter(Boolean).join(' · ');
}
