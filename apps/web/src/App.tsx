import { Link, NavLink, Route, Routes } from 'react-router';

import Toaster from './components/Toaster';
import HomePage from './pages/HomePage';
import PiecePage from './pages/PiecePage';
import PracticePage from './pages/PracticePage';
import RecordingsPage from './pages/RecordingsPage';
import { useMe } from './api/recordings';
import './App.css';

export default function App() {
  const me = useMe();
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-in">
          <Link to="/" className="brand">
            <img src="/rosette.svg" alt="" width={28} height={28} />
            Rosette
          </Link>
          <nav className="nav" aria-label="Pages">
            <NavLink to="/" end>
              Pieces
            </NavLink>
            <NavLink to="/practice">Practice</NavLink>
            {me.data?.features.includes('rate_pieces') && <NavLink to="/recordings">Recordings</NavLink>}
          </nav>
        </div>
      </header>
      <main className="wrap page">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/pieces/:id" element={<PiecePage />} />
          <Route path="/practice" element={<PracticePage />} />
          <Route path="/recordings" element={<RecordingsPage />} />
          <Route path="*" element={<p>Page not found. <Link to="/">Go home</Link></p>} />
        </Routes>
      </main>
      <footer className="wrap credits small muted">
        Guitar sound: “Acoustic Guitar (nylon)” from the FluidR3_GM sound font by Frank Wen, via{' '}
        <a href="https://github.com/gleitz/midi-js-soundfonts">midi-js-soundfonts</a>, licensed{' '}
        <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>. Sheet music recognition by{' '}
        <a href="https://github.com/Audiveris/audiveris">Audiveris</a>.
      </footer>
      <Toaster />
    </>
  );
}
