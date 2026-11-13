// Find music: search IMSLP (public-domain scores) by piece, composer or both, look at the editions of a piece, and
// add one to the library. Nothing is downloaded until you choose a file, after accepting IMSLP's disclaimer once.

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { useMe } from '../api/account';
import { composerWorks, importScore, search, workFiles, type Composer, type Work, type WorkFiles } from '../api/find';
import './FindPage.css';

const kb = (n: number | null) => (!n ? '' : n < 1e6 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const foldText = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
const HINTS: { label: string; title?: string; artist?: string }[] = [
  { label: 'Tárrega', artist: 'Tárrega' },
  { label: 'Sor', artist: 'Fernando Sor' },
  { label: 'Giuliani', artist: 'Giuliani' },
  { label: 'Barrios', artist: 'Barrios' },
];

export default function FindPage() {
  const [params, setParams] = useSearchParams();
  const me = useMe().data!;
  const nav = useNavigate();
  const [title, setTitle] = useState(params.get('title') ?? '');
  const [artist, setArtist] = useState(params.get('artist') ?? '');
  const [guitar, setGuitar] = useState(params.get('guitar') !== '0');
  const [state, setState] = useState<{ busy?: string; error?: string }>({});
  const [composers, setComposers] = useState<Composer[]>([]);
  const [current, setCurrent] = useState<Composer | null>(null);
  const [works, setWorks] = useState<Work[] | null>(null);
  const [filter, setFilter] = useState('');
  const [workId, setWorkId] = useState<string | null>(null);
  const seq = useRef(0);
  const workCard = useRef<HTMLElement>(null);

  async function run(t = title, a = artist, g = guitar) {
    if (!t.trim() && !a.trim()) return;
    const p: Record<string, string> = {};
    if (t.trim()) p.title = t.trim();
    if (a.trim()) p.artist = a.trim();
    if (!g) p.guitar = '0';
    setParams(p, { replace: true });
    const my = ++seq.current;
    setState({ busy: 'Searching IMSLP…' });
    setFilter('');
    try {
      const r = await search(t.trim(), a.trim(), g);
      if (my !== seq.current) return;
      setComposers(r.composers);
      setCurrent(r.composer);
      setWorks(r.works);
      setState({});
      if (r.works.length === 1) setWorkId(r.works[0].id);
    } catch (e) {
      if (my === seq.current) setState({ error: (e as Error).message });
    }
  }
  async function openComposer(c: Composer) {
    setCurrent(c);
    const my = ++seq.current;
    setState({ busy: `Loading ${c.name}’s pieces…` });
    try {
      const r = await composerWorks(c.id, title.trim(), guitar);
      if (my === seq.current) {
        setWorks(r.works);
        setState({});
      }
    } catch (e) {
      if (my === seq.current) setState({ error: (e as Error).message });
    }
  }
  // a search in the address (shared link, back button)
  useEffect(() => {
    if (title || artist) void run();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const f = foldText(filter.trim());
  const shown = (works ?? []).filter((w) => !f || foldText(w.title + ' ' + w.composer).includes(f));

  return (
    <div className="find">
      <header>
        <div className="eyebrow">Public-domain scores</div>
        <h1>Find music</h1>
        <p className="muted">Search IMSLP, the Petrucci Music Library, by piece, composer or both. Nothing is downloaded until you choose a score.</p>
      </header>
      <section className="card">
        <form
          className="fd-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
        >
          <label>
            Piece
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Lágrima, Estudio, Variations" autoComplete="off" />
          </label>
          <label>
            Composer
            <input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="e.g. Tárrega, Sor, Barrios" autoComplete="off" />
          </label>
          <button className="btn primary">Search</button>
        </form>
        <div className="row fd-opts">
          <label className="check small">
            <input
              type="checkbox"
              checked={guitar}
              onChange={(e) => {
                setGuitar(e.target.checked);
                void run(title, artist, e.target.checked);
              }}
            />{' '}
            Guitar music only
          </label>
          <span className="muted small">
            Source:{' '}
            <a href="https://imslp.org" target="_blank" rel="noreferrer">
              IMSLP · Petrucci Music Library
            </a>
          </span>
          {me.features.includes('split_book') && (
            <Link to="/split" className="small fd-split">
              ★ Have a book of pieces? Split it →
            </Link>
          )}
        </div>
      </section>

      <div className="fd-layout">
        <section className="card" aria-labelledby="resH">
          <div className="fd-h">
            <h2 id="resH">Results</h2>
            {works && works.length > 0 && (
              <span className="small muted">
                {shown.length === works.length ? works.length : `${shown.length} of ${works.length}`} {works.length === 1 ? 'piece' : 'pieces'}
              </span>
            )}
          </div>
          {composers.length > 1 && (
            <div className="fd-chips" role="group" aria-label="Composers">
              {composers.map((c) => (
                <button key={c.id} aria-pressed={current?.id === c.id} onClick={() => void openComposer(c)}>
                  {c.name}
                  <small>{c.works}</small>
                </button>
              ))}
            </div>
          )}
          {works && works.length >= 12 && <input type="search" className="fd-filter" placeholder="Filter these titles" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter results" />}
          {state.busy ? (
            <p className="fd-busy" role="status">
              <span className="spin" /> {state.busy}
            </p>
          ) : state.error ? (
            <p className="error">{state.error}</p>
          ) : works == null ? (
            <ul className="fd-hints">
              <li>
                A composer alone lists their pieces:{' '}
                {HINTS.map((h) => (
                  <button key={h.label} className="linklike" onClick={() => (setTitle(''), setArtist(h.artist!), void run('', h.artist!))}>
                    {h.label}
                  </button>
                ))}
              </li>
              <li>
                A piece alone searches every composer:{' '}
                <button className="linklike" onClick={() => (setTitle('Recuerdos de la Alhambra'), setArtist(''), void run('Recuerdos de la Alhambra', ''))}>
                  Recuerdos de la Alhambra
                </button>
              </li>
              <li>
                Both narrow it down:{' '}
                <button className="linklike" onClick={() => (setTitle('Lágrima'), setArtist('Tárrega'), void run('Lágrima', 'Tárrega'))}>
                  Lágrima · Tárrega
                </button>
              </li>
            </ul>
          ) : !works.length ? (
            <p className="muted">
              {artist && !composers.length
                ? `“${artist}” wasn’t found on IMSLP. It only has music that’s out of copyright, so many composers of the last hundred years aren’t there.`
                : `Nothing found${guitar ? ' for guitar: try unticking “Guitar music only”, or other words' : ': try other words'}. A piece still under copyright won’t be there.`}{' '}
              If you own a copy of the score, you can <Link to="/pieces">add it to your library</Link>; it stays private to you.
            </p>
          ) : (
            <>
              {current?.fuzzy && (
                <p className="small fd-near">
                  No composer is spelled “{artist}”. Showing the closest: <b>{current.name}</b>.
                </p>
              )}
              <ul className="fd-works">
                {shown.map((w) => (
                  <li key={w.id}>
                    <button
                      aria-current={w.id === workId}
                      onClick={() => {
                        setWorkId(w.id);
                        if (innerWidth < 900) setTimeout(() => workCard.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
                      }}
                    >
                      <b>{w.title}</b>
                      {!w.guitar && <span className="tag">other</span>}
                      <span className="muted small">{w.composer}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card" aria-labelledby="scoreH" ref={workCard}>
          <h2 id="scoreH">Score</h2>
          {workId ? <WorkPanel id={workId} onAdded={(id) => nav(`/pieces/${id}`)} /> : <p className="muted">Pick a piece to see its editions.</p>}
        </section>
      </div>
    </div>
  );
}

function WorkPanel({ id, onAdded }: { id: string; onAdded(pieceId: string): void }) {
  const [data, setData] = useState<WorkFiles | null>(null);
  const [error, setError] = useState('');
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [nudge, setNudge] = useState(0);
  useEffect(() => {
    let live = true;
    setData(null);
    setError('');
    workFiles(id).then(
      (d) => live && setData(d),
      (e) => live && setError(e.message),
    );
    return () => void (live = false);
  }, [id]);
  if (error && !data) return <p className="error">{error}</p>;
  if (!data)
    return (
      <p className="fd-busy" role="status">
        <span className="spin" /> Reading the IMSLP page…
      </p>
    );
  const { work, files } = data;
  const add = async (fileId: string) => {
    if (!data.accepted && !accept) {
      setNudge((n) => n + 1);
      return;
    }
    setBusy(fileId);
    setError('');
    try {
      const p = await importScore(work.id, fileId, accept);
      onAdded(p.id);
    } catch (e) {
      if (accept) setData({ ...data, accepted: true });
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const facts = [work.year && ['Written', work.year], work.key && ['Key', work.key], work.instrumentation && ['For', work.instrumentation]].filter(Boolean) as [string, string][];
  return (
    <div className="fd-work">
      <h3>{work.title}</h3>
      <p className="muted">{work.composer}</p>
      <p className="small fd-facts">
        {facts.map(([k, v]) => (
          <span key={k}>
            {k} <b>{v}</b>
          </span>
        ))}
        <a href={work.page} target="_blank" rel="noreferrer">
          Open on IMSLP ↗
        </a>
      </p>
      {error && <p className="error small">{error}</p>}
      {!data.accepted && (
        <div className="fd-terms" key={nudge} data-nudge={nudge > 0}>
          <b>Before you download</b>
          <p className="small">
            Scores come from IMSLP. Most are public domain in Canada, where IMSLP is based, but copyright differs by country, and some editions have Creative
            Commons licences.
          </p>
          <label className="check small">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>
              I have read{' '}
              <a href={data.source.terms} target="_blank" rel="noreferrer">
                IMSLP’s disclaimer
              </a>{' '}
              and will only use files I’m allowed to use where I live.
            </span>
          </label>
        </div>
      )}
      {files.length ? (
        <>
          <ul className="fd-files">
            {files.map((f) => (
              <li key={f.id}>
                <span className="fd-desc">{f.description || f.name}</span>
                <button className="btn sm primary" disabled={busy != null} onClick={() => void add(f.id)}>
                  {busy === f.id ? 'Adding…' : 'Add to library'}
                </button>
                <span className="small muted fd-meta">
                  <span className={'tag' + (f.kind === 'MusicXML' ? ' good' : '')}>{f.kind}</span>
                  {f.tablature && <span className="tag">tab</span>}
                  {[f.scan, f.section, f.edition, f.license, kb(f.size)].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
          <p className="muted small">
            MusicXML opens at once. A PDF is read in the background (usually a minute or two). Typeset editions read best; handwritten manuscripts and existing
            tablature read poorly.
          </p>
        </>
      ) : (
        <p className="muted">This page has no score files Rosette can read (only recordings, or other formats).</p>
      )}
    </div>
  );
}
