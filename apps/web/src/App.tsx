import { Link, Route, Routes } from 'react-router';

import HomePage from './pages/HomePage';
import './App.css';

export default function App() {
  return (
    <>
      <header className="topbar">
        <div className="wrap topbar-in">
          <Link to="/" className="brand">
            <img src="/rosette.svg" alt="" width={28} height={28} />
            Rosette
          </Link>
        </div>
      </header>
      <main className="wrap page">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="*" element={<p>Page not found. <Link to="/">Go home</Link></p>} />
        </Routes>
      </main>
    </>
  );
}
