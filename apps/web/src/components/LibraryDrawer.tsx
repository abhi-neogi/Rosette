// The library as a side drawer on a piece's page (O opens it), to switch pieces without leaving the tab.
// A native <dialog>: focus stays inside, Escape and a tap outside close it. Full screen on a phone.

import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';

import { listPieces } from '../api/pieces';
import PieceList from './PieceList';
import './LibraryDrawer.css';

export default function LibraryDrawer({ currentId, onClose }: { currentId: string; onClose(): void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const pieces = useQuery({ queryKey: ['pieces'], queryFn: listPieces });
  useEffect(() => {
    const d = dlg.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={dlg}
      className="libdrawer"
      aria-label="Your pieces"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === dlg.current && onClose()} // the backdrop
    >
      <div className="ld-head">
        <h2>Your pieces</h2>
        <Link to="/pieces" className="btn sm" onClick={onClose}>
          Add a piece
        </Link>
        <button className="btn sm" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {pieces.isPending && <p className="muted">Loading…</p>}
      {pieces.isError && <p className="error">{pieces.error.message}</p>}
      {pieces.data && <PieceList pieces={pieces.data} currentId={currentId} onOpen={onClose} autoFocusSearch={pieces.data.length > 6} />}
    </dialog>
  );
}
