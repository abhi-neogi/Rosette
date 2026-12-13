import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';

import { logout, safeNext, useMe, type Me } from './api/account';
import { authEvents, isApp } from './api/client';
import ServerBox from './components/ServerBox';
import { setPracticeOwner } from './api/practice';
import Toaster, { toast } from './components/Toaster';
import AdminPage from './pages/AdminPage';
import FindPage from './pages/FindPage';
import GuidePage from './pages/GuidePage';
import HomePage from './pages/HomePage';
import LandingPage from './pages/LandingPage';
import LearningPage from './pages/LearningPage';
import LibraryPage from './pages/LibraryPage';
import LoginPage from './pages/LoginPage';
import PiecePage from './pages/PiecePage';
import PracticePage from './pages/PracticePage';
import ProfilePage from './pages/ProfilePage';
import ProgressPage from './pages/ProgressPage';
import RecordingsPage from './pages/RecordingsPage';
import SplitBookPage from './pages/SplitBookPage';
import './App.css';

// trying colours and fonts: admins only for now, and loaded only for them
const ThemeLab = lazy(() => import('./themelab/ThemeLab'));

export default function App() {
  const me = useMe();
  const qc = useQueryClient();
  const loc = useLocation();
  const user = me.data ?? null;

  // a request answered "please sign in" (signed out elsewhere, turned off by an admin): check who we are
  useEffect(() => {
    const h = () => void qc.invalidateQueries({ queryKey: ['me'] });
    authEvents.addEventListener('signed-out', h);
    return () => authEvents.removeEventListener('signed-out', h);
  }, [qc]);
  if (user) setPracticeOwner(user.id);
  // a new page starts at the top, or at its #section
  useEffect(() => {
    if (loc.hash) document.getElementById(loc.hash.slice(1))?.scrollIntoView();
    else scrollTo(0, 0);
  }, [loc.pathname, loc.hash, me.isLoading]);

  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-in">
          <Link to="/" className="brand">
            <img src="/rosette.svg" alt="" width={28} height={28} />
            <span className="brand-name">Rosette</span>
          </Link>
          {user && (
            <nav className="nav" aria-label="Pages">
              <NavLink to="/pieces">Pieces</NavLink>
              <NavLink to="/find">
                <span className="wide-only">Find music</span>
                <span className="narrow-only">Find</span>
              </NavLink>
              <NavLink to="/practice">Practice</NavLink>
              <NavLink to="/progress">Progress</NavLink>
              {user.features.includes('rate_pieces') && (
                <NavLink to="/recordings" className={({ isActive }) => 'wide-only' + (isActive ? ' active' : '')}>
                  Recordings
                </NavLink>
              )}
            </nav>
          )}
          {user && <UserMenu me={user} />}
          {!user && !me.isLoading && (
            <nav className="nav out" aria-label="Site">
              <NavLink to="/guide" className={({ isActive }) => 'wide-only' + (isActive ? ' active' : '')}>
                Guide
              </NavLink>
              <NavLink to="/login" end>
                Sign in
              </NavLink>
              <Link className="btn sm primary nav-cta" to="/login?signup=1">
                Create account
              </Link>
            </nav>
          )}
        </div>
      </header>
      <main className="wrap page">
        {me.isLoading ? (
          <p className="muted">Loading…</p>
        ) : me.isError ? (
          isApp ? (
            <div className="acct-narrow">
              <p className="error">{(me.error as Error).message}</p>
              <ServerBox open />
            </div>
          ) : (
            <p className="error">Can’t reach the Rosette server. Check that it’s running, then reload the page.</p>
          )
        ) : !user ? (
          <Routes>
            <Route path="/" element={isApp ? <Navigate to="/login" replace /> : <LandingPage me={null} />} />
            <Route path="/about" element={<LandingPage me={null} />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/login" element={<LoginPage key={new URLSearchParams(loc.search).has('signup') ? 'up' : 'in'} />} />
            <Route path="*" element={<Navigate to={'/login?next=' + encodeURIComponent(loc.pathname + loc.search)} replace />} />
          </Routes>
        ) : (
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/about" element={<LandingPage me={user} />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/pieces" element={<LibraryPage />} />
            <Route path="/pieces/:id" element={<PiecePage />} />
            <Route path="/practice" element={<PracticePage />} />
            <Route path="/progress" element={<ProgressPage />} />
            <Route path="/learning" element={<LearningPage />} />
            <Route path="/find" element={<FindPage />} />
            {user.features.includes('split_book') && <Route path="/split" element={<SplitBookPage />} />}
            <Route path="/recordings" element={<RecordingsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            {user.role === 'admin' && <Route path="/admin" element={<AdminPage />} />}
            <Route path="/login" element={<Navigate to={safeNext(new URLSearchParams(loc.search).get('next'))} replace />} />
            <Route
              path="*"
              element={
                <p>
                  Page not found. <Link to="/">Go home</Link>
                </p>
              }
            />
          </Routes>
        )}
      </main>
      <footer className="wrap credits small muted">
        <p className="foot-links">
          <Link to="/about">About Rosette</Link> · <Link to="/guide">Guitar guide</Link> · Scores from{' '}
          <a href="https://imslp.org" target="_blank" rel="noreferrer">
            IMSLP
          </a>
          : check copyright where you live. Scores you add are for your own practice and private to your account.
        </p>
        Guitar sound: “Acoustic Guitar (nylon)” from the FluidR3_GM sound font by Frank Wen, via{' '}
        <a href="https://github.com/gleitz/midi-js-soundfonts">midi-js-soundfonts</a>, licensed{' '}
        <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. Sheet music recognition by{' '}
        <a href="https://github.com/Audiveris/audiveris">Audiveris</a>.
      </footer>
      <Toaster />
      {user?.role === 'admin' && (
        <Suspense fallback={null}>
          <ThemeLab />
        </Suspense>
      )}
    </>
  );
}

function UserMenu({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const nav = useNavigate();
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const signOut = async () => {
    setOpen(false);
    await logout().catch(() => {});
    qc.clear(); // nothing of this account stays on screen
    qc.setQueryData(['me'], null);
    nav('/login');
    toast('Signed out.');
  };
  return (
    <div className="usermenu" ref={box}>
      <button className="avatar" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} title={me.name}>
        {(me.name || me.username).slice(0, 1).toUpperCase()}
      </button>
      {open && (
        <div className="um-pop" role="menu">
          <div className="um-who">
            <b>{me.name}</b>
            <span className="muted small">@{me.username}{me.role === 'admin' ? ' · admin' : ''}</span>
          </div>
          <Link role="menuitem" to="/profile" onClick={() => setOpen(false)}>
            Profile
          </Link>
          <Link role="menuitem" to="/guide" onClick={() => setOpen(false)}>
            Guitar guide
          </Link>
          {me.features.includes('rate_pieces') && (
            <Link role="menuitem" className="narrow-only" to="/recordings" onClick={() => setOpen(false)}>
              My recordings
            </Link>
          )}
          {me.role === 'admin' && (
            <Link role="menuitem" to="/admin" onClick={() => setOpen(false)}>
              Accounts (admin)
            </Link>
          )}
          <button role="menuitem" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
