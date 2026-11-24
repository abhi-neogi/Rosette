import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { useMe } from '../api/account';
import { getHealth } from '../api/client';
import { ACCEPT, listPieces, uploadPiece } from '../api/pieces';
import PhotoPages, { type PhotoPage } from '../components/PhotoPages';
import PieceList from '../components/PieceList';
import { inTakenOrder, isPhoto, photoProblem, photosToPdf } from '../pdf/photos';
import './LibraryPage.css';

export default function LibraryPage() {
  const me = useMe().data;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const health = useQuery({ queryKey: ['health'], queryFn: getHealth });
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  const [pages, setPages] = useState<PhotoPage[]>([]);
  const [title, setTitle] = useState('');
  const [joining, setJoining] = useState(false);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState('');
  const upload = useMutation({
    mutationFn: ({ file, photos = 0 }: { file: File; photos?: number }) => uploadPiece(file, photos),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['pieces'] });
      navigate(`/pieces/${p.id}`);
    },
  });

  const nextKey = useRef(0); // (not crypto.randomUUID: that is missing on http:// pages, as on a phone over Wi-Fi)

  // Photos gather as pages (a piece is often several); a PDF or MusicXML file goes straight up.
  const pick = async (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (input.current) input.current.value = ''; // so the same photo can be picked again
    if (!files.length) return;
    setNote('');
    upload.reset();
    const photos = files.filter(isPhoto);
    const others = files.filter((f) => !isPhoto(f));
    if (photos.length) {
      // photos that won't open or are too small to read are left out now, not found out after a long read
      setChecking(true);
      const problems = await Promise.all(photos.map(photoProblem));
      setChecking(false);
      const usable = photos.filter((_, i) => !problems[i]);
      setPages((ps) => [...ps, ...inTakenOrder(usable).map((file) => ({ key: String(++nextKey.current), file }))]);
      const notes = problems.filter((p): p is string => !!p);
      if (others.length)
        notes.push(`Only photos can be pages; add ${others.map((f) => f.name).join(', ')} on its own.`);
      setNote(notes.join(' '));
    } else if (pages.length) setNote('Add photos here, or Cancel to add a PDF or MusicXML file instead.');
    else if (others.length > 1) setNote('One file at a time, please (or several photos of one piece).');
    else upload.mutate({ file: others[0] });
  };

  const readPages = async () => {
    setJoining(true);
    setNote('');
    try {
      const pdf = await photosToPdf(pages.map((p) => p.file));
      const name = (title.trim() || 'Photographed score').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 190);
      upload.mutate(
        { file: new File([pdf as BlobPart], `${name}.pdf`, { type: 'application/pdf' }), photos: pages.length },
        { onSuccess: () => setPages([]) },
      );
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setJoining(false);
    }
  };
  const busy = checking
    ? 'Checking the photos…'
    : joining
      ? 'Putting the pages together…'
      : upload.isPending
        ? 'Uploading…'
        : null;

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
          void pick(e.dataTransfer.files);
        }}
      >
        <h1>Sheet music to guitar tab</h1>
        <p>
          Add a PDF or photo of classical guitar music, or a MusicXML file. Rosette reads it, works out a comfortable
          fingering and plays it back.
        </p>
        <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void pick(e.target.files)} />
        {pages.length ? (
          <PhotoPages
            pages={pages}
            onChange={setPages}
            onAddMore={() => input.current?.click()}
            title={title}
            onTitle={setTitle}
            onRead={() => void readPages()}
            onCancel={() => {
              setPages([]);
              setNote('');
            }}
            busy={busy}
          />
        ) : (
          <>
            <button className="btn primary" disabled={!!busy} onClick={() => input.current?.click()}>
              {busy ?? 'Choose a file'}
            </button>
            <span className="muted small hide-touch"> or drop it here · several photos make one piece</span>
          </>
        )}
        <p className="small home-more">
          No score yet? <Link to="/find">Find public-domain music on IMSLP →</Link>
          {me?.features.includes('split_book') && (
            <>
              {' '}
              · <Link to="/split">★ Split a book of pieces →</Link>
            </>
          )}
        </p>
        {note && <p className="error small">{note}</p>}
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
        {!!pieces.data?.length && <PieceList pieces={pieces.data} />}
      </section>
    </>
  );
}
