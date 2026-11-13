// The landing page: what Rosette is, for someone arriving for the first time. A hero with six strings to brush or
// tap (they sound), search, the greats of the classical guitar with their lifetimes, how it works, and a way in.

import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import type { Me } from '../api/account';
import { OPEN_STRINGS, hz, pluck } from '../audio/pluck';
import { GREATS, type Great } from '../content/greats';
import './LandingPage.css';

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function LandingPage({ me }: { me: Me | null }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const first = me ? (me.name || me.username).split(' ')[0] : '';
  useReveal();
  return (
    <div className="landing">
      <section className="ld-hero" aria-labelledby="heroH">
        <HeroStrings />
        <div className="wrap ld-copy">
          <div className="ld-eyebrow">For classical guitarists</div>
          <h1 id="heroH">
            Play the music of the <em>masters</em>.
          </h1>
          <p className="ld-lede">
            Find public-domain scores by Sor, Giuliani, Tárrega and hundreds more. Turn them into comfortable fingerings, then practise with a metronome that
            listens to you.
          </p>
          <form
            className="ld-find"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              nav('/find' + (q.trim() ? '?artist=' + encodeURIComponent(q.trim()) : ''));
            }}
          >
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a composer…" aria-label="Search a composer" autoComplete="off" />
            <button className="ld-pill gold">Search</button>
          </form>
          <div className="ld-ctas">
            {me ? (
              <Link className="ld-pill ghost" to="/">
                Welcome back, {first}. Go to your home →
              </Link>
            ) : (
              <>
                <Link className="ld-pill gold" to="/login?signup=1">
                  Start practising, free
                </Link>
                <a className="ld-pill ghost" href="#greats">
                  Meet the greats ↓
                </a>
              </>
            )}
          </div>
        </div>
      </section>

      <section className="ld-s" id="greats" aria-labelledby="greatsH">
        <div className="wrap">
          <div className="ld-shead reveal">
            <div>
              <div className="eyebrow">Two centuries of six strings</div>
              <h2 id="greatsH">
                The <em>greats</em> of the classical guitar
              </h2>
            </div>
            <p>From the salons of Paris and Vienna to the world’s concert halls. These players and composers made the guitar what it is, and their music is waiting for you.</p>
          </div>
          <Greats />
          <p className="muted small ld-note">
            Older works are generally public domain. Music by 20th-century masters may still be under copyright where you live, so Find music shows only what IMSLP can
            share.
          </p>
        </div>
      </section>

      <section className="ld-s ld-how" aria-labelledby="howH">
        <div className="wrap">
          <div className="ld-shead reveal">
            <div>
              <div className="eyebrow">How it works</div>
              <h2 id="howH">
                From the archive to your <em>fingers</em>
              </h2>
            </div>
            <p>Three steps, one place. Your library, fingerings and practice history stay in your account.</p>
          </div>
          <div className="ld-steps">
            <Step n="01" title="Find" to="/find" link="Find music" art={<ArtFind />}>
              Search by composer, piece, or both. You only see titles until you pick one, and nothing is downloaded until you choose an edition.
            </Step>
            <Step n="02" title="Finger" to="/pieces" link="Your pieces" art={<ArtTab />}>
              The score becomes guitar tab with the most comfortable fingering. Change any bar or note, or choose easiest, fewest shifts or warmest tone.
            </Step>
            <Step n="03" title="Practise" to="/practice" link="Practice room" art={<ArtPractice />}>
              Play along with the click, record a take and get scores for timing, notes and tone. Watch your streak and tempo grow over the weeks.
            </Step>
          </div>
        </div>
      </section>

      <section className="ld-close" aria-labelledby="closeH">
        <svg viewBox="0 0 400 400" aria-hidden="true" className="ld-close-art">
          {Array.from({ length: 9 }, (_, i) => (
            <circle key={i} cx="200" cy="200" r={40 + i * 18} fill="none" stroke="currentColor" strokeWidth={i % 3 ? 0.8 : 1.6} strokeDasharray={i % 2 ? '2 5' : undefined} />
          ))}
        </svg>
        <div className="wrap">
          <h2 id="closeH">
            Your next piece is <em>already written</em>.
          </h2>
          <div className="ld-ctas">
            {me ? (
              <>
                <Link className="ld-pill gold" to="/find">
                  Find your next piece
                </Link>
                <Link className="ld-pill ghost" to="/practice">
                  Practice room
                </Link>
              </>
            ) : (
              <>
                <Link className="ld-pill gold" to="/login?signup=1">
                  Create a free account
                </Link>
                <Link className="ld-pill ghost" to="/login">
                  Sign in
                </Link>
              </>
            )}
            <Link className="ld-pill ghost" to="/guide">
              The guitar guide
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Sections fade up as they come into view (not with reduced motion). */
function useReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll('.landing .reveal')];
    // a data attribute, not a class: React re-renders classNames (a highlighted card) but leaves this alone
    if (reduceMotion() || !('IntersectionObserver' in window)) return void els.forEach((e) => e.setAttribute('data-in', ''));
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (!e.isIntersecting) return;
          e.target.setAttribute('data-in', '');
          io.unobserve(e.target);
        }),
      { threshold: 0.12 },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);
}

// ---------- the hero's strings ----------
function HeroStrings() {
  const cv = useRef<HTMLCanvasElement>(null);
  const strum = useRef<() => void>(() => {});
  useEffect(() => {
    const canvas = cv.current!,
      cx = canvas.getContext('2d')!;
    const S = [...OPEN_STRINGS].reverse().map((m, i) => ({ f: hz(m), amp: 0, phase: 0, y: 0, w: 2.6 - i * 0.32 }));
    let W = 0,
      H = 0,
      lastY: number | null = null,
      raf = 0;
    const t0 = performance.now(),
      reduce = reduceMotion();
    const size = () => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const gap = Math.min(20, H / 34),
        mid = H - (W < 760 ? 70 : 110) - gap * 2.5;
      S.forEach((s, i) => (s.y = mid + (i - 2.5) * gap));
    };
    const play = (i: number, strength: number) => {
      S[i].amp = Math.min(14, S[i].amp + 9 * strength);
      pluck(S[i].f, strength);
      if (reduce) draw(performance.now());
    };
    strum.current = () => S.forEach((_, k) => setTimeout(() => play(k, 0.7), k * 38));
    const rosette = (x: number, y: number, r: number, t: number) => {
      cx.save();
      cx.translate(x, y);
      for (let k = 0; k < 7; k++) {
        cx.beginPath();
        cx.arc(0, 0, r + k * 14, 0, Math.PI * 2);
        cx.strokeStyle = k % 3 === 0 ? 'rgba(201,163,90,.55)' : 'rgba(201,163,90,.16)';
        cx.lineWidth = k % 3 === 0 ? 1.6 : 1;
        cx.stroke();
      }
      cx.rotate(t * 0.00002);
      for (let k = 0; k < 64; k++) {
        const a = (k / 64) * Math.PI * 2,
          r2 = r + 30 + (k % 4 === 0 ? 8 : 0);
        cx.beginPath();
        cx.moveTo(Math.cos(a) * (r + 18), Math.sin(a) * (r + 18));
        cx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
        cx.strokeStyle = 'rgba(201,163,90,.4)';
        cx.lineWidth = 1;
        cx.stroke();
      }
      cx.beginPath();
      cx.arc(0, 0, r, 0, Math.PI * 2);
      cx.fillStyle = '#0a0806';
      cx.fill();
      cx.restore();
    };
    function draw(now: number) {
      cx.clearRect(0, 0, W, H);
      const rr = Math.min(120, W * 0.11);
      rosette(W < 760 ? W * 0.84 : W * 0.78, S[0].y + (S[5].y - S[0].y) / 2, rr, now - t0);
      // faint staves drifting in the background
      cx.strokeStyle = 'rgba(243,234,216,.045)';
      cx.lineWidth = 1;
      for (let st = 0; st < 3; st++)
        for (let l = 0; l < 5; l++) {
          const y = H * (0.14 + st * 0.3) + l * 9;
          cx.beginPath();
          cx.moveTo(0, y);
          cx.lineTo(W, y);
          cx.stroke();
        }
      S.forEach((s, i) => {
        s.amp *= 0.965;
        if (s.amp < 0.05) s.amp = 0;
        s.phase += 0.35 + i * 0.07;
        cx.beginPath();
        for (let x = 0; x <= W; x += 6) {
          const env = Math.sin((Math.PI * x) / W);
          const y = s.y + Math.sin(s.phase) * s.amp * env * Math.sin(((Math.PI * x) / W) * 2 + i);
          if (x === 0) cx.moveTo(x, y);
          else cx.lineTo(x, y);
        }
        const glow = Math.min(1, s.amp / 8);
        cx.strokeStyle = `rgba(233,${220 - 40 * glow},${192 - 100 * glow},${0.55 + 0.45 * glow})`;
        cx.lineWidth = s.w;
        cx.shadowColor = 'rgba(201,163,90,.8)';
        cx.shadowBlur = 14 * glow;
        cx.stroke();
        cx.shadowBlur = 0;
      });
      cx.strokeStyle = 'rgba(201,163,90,.18)';
      cx.lineWidth = 2;
      for (let f = 0; f < 6; f++) {
        const x = W * 0.05 + f * Math.max(34, W * 0.06) * Math.pow(0.94, f);
        cx.beginPath();
        cx.moveTo(x, S[0].y - 10);
        cx.lineTo(x, S[5].y + 10);
        cx.stroke();
      }
      if (!reduce) raf = requestAnimationFrame(draw);
    }
    const localY = (e: PointerEvent) => e.clientY - canvas.getBoundingClientRect().top;
    const nearest = (y: number) => {
      let b = -1,
        d = 1e9;
      S.forEach((s, i) => {
        const dd = Math.abs(s.y - y);
        if (dd < d) {
          d = dd;
          b = i;
        }
      });
      return d < 14 ? b : -1;
    };
    const move = (e: PointerEvent) => {
      const y = localY(e);
      if (lastY != null) S.forEach((s, i) => (lastY! - s.y) * (y - s.y) < 0 && play(i, 0.55));
      lastY = y;
    };
    const leave = () => (lastY = null);
    const down = (e: PointerEvent) => {
      const i = nearest(localY(e));
      if (i >= 0) play(i, 1);
      else strum.current();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('pointerdown', down);
    addEventListener('resize', size);
    size();
    if (reduce) draw(performance.now());
    else raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', size);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointerdown', down);
    };
  }, []);
  return (
    <>
      <canvas ref={cv} className="ld-strings" aria-hidden="true" />
      <button className="ld-pluck" onClick={() => strum.current()}>
        <i aria-hidden="true" />
        Strum the strings (or brush them)
      </button>
    </>
  );
}

// ---------- the greats ----------
function Greats() {
  const [on, setOn] = useState<number | null>(null);
  const cards = useRef<(HTMLElement | null)[]>([]);
  const Y0 = 1770,
    Y1 = 2025,
    pct = (y: number) => ((y - Y0) / (Y1 - Y0)) * 100;
  return (
    <>
      <div className="ld-tl reveal" aria-label="Lifetimes, 1770 to 2025" role="group">
        <div className="ld-tl-grid" aria-hidden="true">
          {[1800, 1850, 1900, 1950, 2000].map((y) => (
            <i key={y} style={{ left: pct(y) + '%' }} />
          ))}
        </div>
        {GREATS.map((g, i) => (
          <div key={g.name} className="ld-tl-row">
            <button
              className={'ld-span' + (on === i ? ' on' : '')}
              style={{ left: pct(g.born) + '%', width: pct(g.died) - pct(g.born) + '%' }}
              onPointerEnter={() => setOn(i)}
              onFocus={() => setOn(i)}
              onClick={() => cards.current[i]?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' })}
              aria-label={`${g.name}, ${g.born} to ${g.died}`}
            >
              <span className="full">
                {g.name} · {g.born}–{g.died}
              </span>
              <span className="short">{g.short}</span>
            </button>
          </div>
        ))}
        <div className="ld-tl-ticks" aria-hidden="true">
          {[1800, 1850, 1900, 1950, 2000].map((y) => (
            <span key={y} style={{ left: pct(y) + '%' }}>
              {y}
            </span>
          ))}
        </div>
      </div>
      <div className="ld-greats">
        {GREATS.map((g, i) => (
          <article key={g.name} ref={(el) => void (cards.current[i] = el)} className={'ld-g reveal' + (on === i ? ' on' : '')} onPointerEnter={() => setOn(i)}>
            <Emblem g={g} />
            <div className="ld-from">{g.from}</div>
            <h3>{g.name}</h3>
            <p>{g.line}</p>
            <div className="ld-works">
              {g.works.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            {g.practice ? (
              <Link className="ld-go" to="/practice">
                Practise his scales →
              </Link>
            ) : (
              <Link className="ld-go" to={'/find?artist=' + encodeURIComponent(g.q)}>
                Find their music →
              </Link>
            )}
          </article>
        ))}
      </div>
    </>
  );
}

/** An abstract emblem for each player: rings, petals and strings, drawn from a seed. */
function Emblem({ g }: { g: Great }) {
  let r = g.seed * 9301 + 49297;
  const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  const W = 320,
    H = 200,
    cxp = 90 + rnd() * 140,
    cyp = 100;
  const petals = 5 + Math.floor(rnd() * 8),
    rings = 3 + Math.floor(rnd() * 4);
  const ringEls = Array.from({ length: rings }, (_, i) => (
    <circle key={'r' + i} cx={cxp} cy={cyp} r={18 + i * 13} fill="none" className={i === rings - 1 ? 'em-ring last' : 'em-ring'} strokeDasharray={i % 2 ? '2 4' : undefined} />
  ));
  const petalEls = Array.from({ length: petals }, (_, k) => {
    const a = (k / petals) * Math.PI * 2 + rnd() * 0.2,
      len = 30 + rings * 13,
      px = cxp + Math.cos(a) * len * 0.55,
      py = cyp + Math.sin(a) * len * 0.55;
    return <ellipse key={'p' + k} cx={px} cy={py} rx={len * 0.42} ry={5 + rnd() * 5} transform={`rotate(${(a * 180) / Math.PI} ${px} ${py})`} className="em-petal" opacity={0.14 + rnd() * 0.18} />;
  });
  const strings = Array.from({ length: 6 }, (_, s) => {
    const y = 70 + s * 12;
    return <line key={'s' + s} x1={0} y1={y} x2={W} y2={y + (rnd() - 0.5) * 8} className="em-string" strokeWidth={1.4 - s * 0.15} />;
  });
  return (
    <svg className="ld-em" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {ringEls}
      {petalEls}
      <circle cx={cxp} cy={cyp} r={14} className="em-hole" />
      {strings}
      <text x={W - 14} y={H - 14} textAnchor="end" className="em-years">
        {g.born}–{g.died}
      </text>
    </svg>
  );
}

// ---------- how it works ----------
function Step({ n, title, to, link, art, children }: { n: string; title: string; to: string; link: string; art: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="ld-step reveal">
      <div className="ld-n">{n}</div>
      <h3>{title}</h3>
      <p>{children}</p>
      {art}
      <Link to={to}>{link} →</Link>
    </div>
  );
}
const ArtFind = () => (
  <svg viewBox="0 0 300 120" aria-hidden="true">
    {[0, 1, 2, 3].map((k) => (
      <rect key={k} x={30 + k * 16} y={14 + k * 8} width={120} height={92 - k * 4} rx={6} className="a-paper" />
    ))}
    {[0, 1, 2, 3, 4].map((l) => (
      <line key={l} x1={88} y1={52 + l * 6} x2={192} y2={52 + l * 6} className="a-ink" />
    ))}
    {[
      [104, 58],
      [120, 52],
      [136, 64],
      [152, 46],
      [170, 58],
    ].map(([x, y]) => (
      <ellipse key={x} cx={x} cy={y} rx={4} ry={3} className="a-note" />
    ))}
    <circle cx={236} cy={50} r={26} className="a-lens" />
    <line x1={255} y1={69} x2={278} y2={92} className="a-lens handle" />
  </svg>
);
const ArtTab = () => (
  <svg viewBox="0 0 300 120" aria-hidden="true">
    {[0, 1, 2, 3, 4, 5].map((s) => (
      <line key={s} x1={20} y1={24 + s * 14} x2={280} y2={24 + s * 14} className="a-ink" />
    ))}
    {[
      [60, 0, '0'],
      [90, 1, '1'],
      [120, 2, '2'],
      [150, 3, '2'],
      [180, 1, '3'],
      [210, 0, '5'],
      [240, 4, '0'],
    ].map(([x, s, f]) => (
      <g key={x as number}>
        <rect x={(x as number) - 7} y={24 + (s as number) * 14 - 7} width={14} height={14} rx={3} className="a-paper solid" />
        <text x={x as number} y={24 + (s as number) * 14 + 4} textAnchor="middle" className="a-fret">
          {f}
        </text>
      </g>
    ))}
  </svg>
);
const ArtPractice = () => (
  <svg viewBox="0 0 300 120" aria-hidden="true">
    <path d="M70 105 L110 15 L150 105 Z" className="a-paper" />
    <line x1={110} y1={95} x2={128} y2={35} className="a-lens handle" />
    <circle cx={126} cy={42} r={6} className="a-note gold" />
    {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
      <rect key={i} x={180 + i * 13} y={100 - [20, 34, 28, 46, 40, 58, 52, 70][i]} width={9} height={[20, 34, 28, 46, 40, 58, 52, 70][i]} rx={3} className="a-bar" />
    ))}
  </svg>
);
