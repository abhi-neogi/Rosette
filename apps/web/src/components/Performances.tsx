// Performances: YouTube videos of the piece, played in YouTube's own embedded player (nothing is downloaded), with
// the tab following along. Sync once per video by tapping at bar lines while it plays (B, or the Tap button); the
// taps are saved with the piece. Tapping a bar number then jumps the video there.

import { addTap, scoreToVideo, tapBar, videoToScore, type Measure, type Tap, type YouTubeVideo } from '@rosette/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { findOptions, searchVideos, videoInfo, type VideoInfo } from '../api/find';
import { putVideos, type Piece } from '../api/pieces';
import type { Player } from '../audio/player';
import { toast } from './Toaster';
import './Performances.css';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}
let apiReady: Promise<void> | null = null;
function youTubeApi(): Promise<void> {
  apiReady ??= new Promise((res, rej) => {
    if (window.YT?.Player) return res();
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => (prev?.(), res());
    const sc = document.createElement('script');
    sc.src = 'https://www.youtube.com/iframe_api';
    sc.onerror = () => ((apiReady = null), rej(new Error('YouTube could not be loaded.')));
    document.head.append(sc);
  });
  return apiReady;
}

export interface PerformancesHandle {
  /** a bar number was chosen: with a synced video open, jump the video there -> true if it did */
  seekBar(bar: number): boolean;
}
interface Props {
  piece: Piece;
  title: string;
  measures: Measure[];
  fromBar: number;
  player: Player;
  handle: React.RefObject<PerformancesHandle | null>;
  onClose(): void;
}

export default function Performances({ piece, title, measures: ms, fromBar, player, handle, onClose }: Props) {
  const qc = useQueryClient();
  const opts = useQuery({ queryKey: ['find-options'], queryFn: findOptions, staleTime: Infinity });
  const [videos, setVideos] = useState<YouTubeVideo[]>(piece.videos ?? []);
  const [curId, setCurId] = useState<string | null>(videos[0]?.id ?? null);
  const cur = videos.find((v) => v.id === curId) ?? null;
  const [tapAt, setTapAt] = useState(fromBar);
  const [follow, setFollow] = useState(true);
  const [msg, setMsg] = useState('');
  const [link, setLink] = useState('');
  const [query, setQuery] = useState([title, piece.composer, 'guitar'].filter(Boolean).join(' '));
  const [results, setResults] = useState<VideoInfo[] | null>(null);
  const [floating, setFloating] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const yt = useRef<any>(null);
  const host = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const undo = useRef<Tap[]>([]);
  const curRef = useRef(cur);
  curRef.current = cur;
  const followRef = useRef(follow);
  followRef.current = follow;

  // save (a moment after the last change), and keep the piece in the cache up to date
  const saveT = useRef(0);
  const save = (next: YouTubeVideo[]) => {
    setVideos(next);
    window.clearTimeout(saveT.current);
    saveT.current = window.setTimeout(() => {
      putVideos(piece.id, next).then((p) => qc.setQueryData(['piece', piece.id], p), (e) => toast(e.message));
    }, 400);
  };
  const setTaps = (taps: Tap[]) => cur && save(videos.map((v) => (v.id === cur.id ? { ...v, taps } : v)));

  // the YouTube player
  useEffect(() => {
    if (!curId) return;
    let live = true;
    youTubeApi().then(
      () => {
        if (!live || !host.current) return;
        if (yt.current?.cueVideoById) return void yt.current.cueVideoById(curId);
        const el = document.createElement('div');
        host.current.replaceChildren(el);
        yt.current = new window.YT.Player(el, {
          host: 'https://www.youtube-nocookie.com',
          videoId: curId,
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
          events: { onStateChange: (e: { data: number }) => e.data === window.YT.PlayerState.PLAYING && player.playing && player.stop() },
        });
      },
      (e) => live && setMsg(e.message),
    );
    return () => void (live = false);
  }, [curId, player]);
  useEffect(
    () => () => {
      yt.current?.destroy?.();
      player.showPosition(null);
    },
    [player],
  );

  // while the video plays, the tab cursor follows it
  useEffect(() => {
    let raf = 0;
    const end = ms[ms.length - 1].start + ms[ms.length - 1].length;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const p = yt.current,
        v = curRef.current;
      if (!p?.getPlayerState || !v || !followRef.current) return;
      const st = p.getPlayerState();
      if (st !== 1 && st !== 3) return; // playing or buffering
      const q = videoToScore(ms, v.taps, p.getCurrentTime());
      player.showPosition(q != null && q >= -1e-6 && q < end ? q : null);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ms, player]);

  // float the video in a corner when its place scrolls out of view
  useEffect(() => {
    if (!holder.current || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setFloating(!e.isIntersecting), { threshold: 0.35 });
    io.observe(holder.current);
    return () => io.disconnect();
  }, []);

  handle.current = {
    seekBar(bar) {
      const v = curRef.current,
        p = yt.current;
      if (!v || !p?.seekTo || v.taps.length < 2) return false;
      const t = scoreToVideo(ms, v.taps, ms[bar].start);
      if (t == null) return false;
      p.seekTo(Math.max(0, t - 0.3), true);
      p.playVideo();
      return true;
    },
  };

  const tap = () => {
    const p = yt.current;
    if (!cur || !p?.getCurrentTime) return;
    const t = p.getCurrentTime();
    const next = addTap(ms, cur.taps, tapAt, t);
    undo.current.push(next.find((x) => x[1] === Math.round(t * 1000) / 1000)!);
    setTaps(next);
    setTapAt(Math.min(ms.length - 1, tapAt + 1));
  };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const t = (e.target instanceof HTMLElement ? e.target : document.body) as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (e.key === 'b' || e.key === 'B') {
      e.preventDefault();
      tap();
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, []);

  const add = (info: VideoInfo) => {
    if (!videos.some((v) => v.id === info.id)) save([...videos, { id: info.id, title: info.title, channel: info.channel, thumb: info.thumb, taps: [] }]);
    setCurId(info.id);
    setLink('');
    setMsg('');
    setTapAt(fromBar);
  };
  const remove = (v: YouTubeVideo) => {
    if (sure !== v.id) {
      setSure(v.id);
      setTimeout(() => setSure((s) => (s === v.id ? null : s)), 3500);
      return;
    }
    const next = videos.filter((x) => x.id !== v.id);
    save(next);
    if (curId === v.id) {
      yt.current?.stopVideo?.();
      setCurId(next[0]?.id ?? null);
    }
  };
  const n = cur?.taps.length ?? 0;

  return (
    <section className="card perf" id="perfPanel" aria-labelledby="perfH">
      <div className="perf-head">
        <h2 id="perfH">▶ Performances</h2>
        <button className="btn sm" onClick={onClose} aria-label="Close Performances">
          ✕
        </button>
      </div>
      <div className="perf-grid">
        <div>
          <ul className="perf-list">
            {videos.length ? (
              videos.map((v) => (
                <li key={v.id} aria-current={v.id === curId}>
                  <button className="perf-pick" onClick={() => (setCurId(v.id), setTapAt(v.taps.length ? Math.min(ms.length - 1, tapBar(ms, v.taps[v.taps.length - 1]) + 1) : fromBar))}>
                    <img alt="" src={v.thumb} width={96} height={54} loading="lazy" />
                    <span>
                      <span className="perf-t">{v.title || v.id}</span>
                      <span className="muted small">
                        {v.channel}
                        {v.taps.length >= 2 ? ' · synced' : ''}
                      </span>
                    </span>
                  </button>
                  <button className="btn sm" aria-label={`Remove ${v.title}`} onClick={() => remove(v)}>
                    {sure === v.id ? 'Remove?' : '×'}
                  </button>
                </li>
              ))
            ) : (
              <li className="muted small">None yet. Find one on YouTube, then paste its link below.</li>
            )}
          </ul>
          <form
            className="row perf-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!link.trim()) return;
              videoInfo(link.trim()).then(add, (err) => setMsg(err.message));
            }}
          >
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a YouTube link" aria-label="YouTube link" />
            <button className="btn sm primary">Add</button>
            <a
              className="btn sm"
              href={'https://www.youtube.com/results?search_query=' + encodeURIComponent([title, piece.composer, 'classical guitar'].filter(Boolean).join(' '))}
              target="_blank"
              rel="noreferrer"
            >
              Find on YouTube ↗
            </a>
          </form>
          {opts.data?.youtubeSearch && (
            <form
              className="row perf-add"
              onSubmit={(e) => {
                e.preventDefault();
                setResults(null);
                searchVideos(query).then(setResults, (err) => setMsg(err.message));
              }}
            >
              <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search YouTube" />
              <button className="btn sm">Search</button>
            </form>
          )}
          {results && (
            <ul className="perf-list">
              {results.length ? (
                results.map((r) => (
                  <li key={r.id}>
                    <span className="perf-pick">
                      <img alt="" src={r.thumb} width={96} height={54} loading="lazy" />
                      <span>
                        <span className="perf-t">{r.title}</span>
                        <span className="muted small">
                          {[r.channel, r.duration != null ? Math.floor(r.duration / 60) + ':' + String(r.duration % 60).padStart(2, '0') : ''].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </span>
                    <button className="btn sm" onClick={() => add(r)}>
                      Add
                    </button>
                  </li>
                ))
              ) : (
                <li className="muted small">Nothing found.</li>
              )}
            </ul>
          )}
          {msg && (
            <p className="error small" role="alert">
              {msg}
            </p>
          )}
        </div>
        <div>
          <div ref={holder} className="perf-holder">
            <div className={'perf-video' + (floating && cur ? ' float' : '')}>
              <div ref={host} className="perf-frame" />
              {floating && cur && (
                <button className="btn sm perf-back" onClick={() => holder.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
                  Back to the video
                </button>
              )}
            </div>
            {!cur && <p className="muted small perf-empty">Add a video to watch it here, next to the tab.</p>}
          </div>
          {cur && (
            <div className="perf-sync">
              <div className="row">
                <label className="small">
                  Bar{' '}
                  <input
                    type="number"
                    min={1}
                    max={ms.length}
                    value={tapAt + 1}
                    aria-label="Bar to tap next"
                    onChange={(e) => setTapAt(Math.max(0, Math.min(ms.length - 1, (+e.target.value || 1) - 1)))}
                  />
                </label>
                <button className="btn primary sm" onClick={tap} title="Tap as the bar starts (B)">
                  Tap bar {ms[tapAt]?.number}
                </button>
                <button
                  className="btn sm"
                  disabled={!undo.current.length}
                  onClick={() => {
                    const tp = undo.current.pop();
                    if (!tp) return;
                    setTaps(cur.taps.filter((x) => x !== tp && !(x[0] === tp[0] && x[1] === tp[1])));
                    setTapAt(tapBar(ms, tp));
                  }}
                >
                  Undo tap
                </button>
                <button
                  className="btn sm"
                  disabled={!n}
                  onClick={() => {
                    if (sure !== 'clear') {
                      setSure('clear');
                      setTimeout(() => setSure((s) => (s === 'clear' ? null : s)), 3500);
                      return;
                    }
                    setSure(null);
                    undo.current = [];
                    setTaps([]);
                    setTapAt(fromBar);
                  }}
                >
                  {sure === 'clear' ? 'Click again to clear' : 'Clear sync'}
                </button>
                <label className="check small">
                  <input type="checkbox" checked={follow} onChange={(e) => (setFollow(e.target.checked), player.showPosition(null))} /> Tab follows the video
                </label>
              </div>
              <p className="small muted" role="status">
                {n >= 2 ? `Synced: ${n} taps. Tap a bar number on the tab to jump the video there.` : n === 1 ? '1 tap: one more to start following.' : 'Not synced yet.'}
                {n < 6 && ' Play the video and press B (or Tap) as each bar starts; a repeat is fine, just tap the bar it goes back to.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
