"""Recognition jobs: reading an uploaded PDF or image in the background.

Reading a page takes Audiveris 15-60 seconds, too long to hold an HTTP request open (phones drop slow
requests, and proxies time out). So an upload returns at once with status "reading"; a worker thread does the
work and records the result in the database; the app asks for the piece's status until it's "ready".

The queue is in-process, which suits one server. With several servers it would move to a shared queue
(Redis, a database table or a cloud queue) with separate worker processes; the job itself wouldn't change.
"""

import logging
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import PurePosixPath

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from ..config import Settings
from ..models import Piece
from ..storage import BlobStore
from .audiveris import Reading, RecognitionError, Unreadable, read_score
from .quality import unreadable_message

log = logging.getLogger("rosette.recognition")

# (settings, file bytes, extension, resolutions or None for the usual ones) -> readings, best first
Reader = Callable[[Settings, bytes, str, tuple[int, ...] | None], list[Reading]]


def _from_photos(piece: Piece) -> bool:
    """Photographed pages: an image file, or photos the app joined into one PDF (source "photos")."""
    return PurePosixPath(piece.original_name).suffix.lower() != ".pdf" or bool((piece.source or {}).get("photos"))


class Recognizer:
    def __init__(
        self, settings: Settings, sessions: sessionmaker[Session], blobs: BlobStore, reader: Reader | None = None
    ):
        self.settings = settings
        self.sessions = sessions
        self.blobs = blobs
        self.reader: Reader = reader or (lambda s, data, ext, dpis=None: read_score(s, data, ext, dpis))
        self.pool = ThreadPoolExecutor(max_workers=max(1, settings.omr_workers), thread_name_prefix="omr")
        self.stopping = False

    def submit(self, piece_id: str) -> Future:
        return self.pool.submit(self._run, piece_id)

    def submit_reread(self, piece_id: str) -> Future:
        return self.pool.submit(self._reread, piece_id)

    def resume_unfinished(self) -> int:
        """Pieces left "reading" (or being read again) when the server stopped are read again."""
        with self.sessions() as s:
            ids = list(s.scalars(select(Piece.id).where(Piece.status == "reading")))
            again = list(s.scalars(select(Piece.id).where(Piece.rereading.is_(True))))
        for pid in ids:
            self.submit(pid)
        for pid in again:
            self.submit_reread(pid)
        return len(ids) + len(again)

    def shutdown(self) -> None:
        # a job still running is left "reading" in the database and starts again next time
        self.stopping = True
        self.pool.shutdown(wait=False, cancel_futures=True)

    def _run(self, piece_id: str) -> None:
        # 1. Read: copy out what the work needs, then let the session (and its transaction) go
        with self.sessions() as s:
            piece = s.get(Piece, piece_id)
            if not piece or piece.status != "reading":
                return
            key, name = piece.original_key, piece.original_name
            photos = _from_photos(piece)

        # 2. Work: no database connection is held while Audiveris runs
        data = self.blobs.get(key)
        ext = PurePosixPath(name).suffix.lower()
        folder = key.rsplit("/", 1)[0]
        try:
            readings = self.reader(self.settings, data, ext, None)
            if self.stopping:
                return
            main, others = readings[0], readings[1:]
            score_key = f"{folder}/score.mxl"
            self.blobs.put(score_key, main.mxl, "application/vnd.recordare.musicxml")
            keys = []
            for r in others:
                k = f"{folder}/reading-{r.dpi}.mxl"
                self.blobs.put(k, r.mxl, "application/vnd.recordare.musicxml")
                keys.append(k)
            result = {"score_key": score_key, "reading_keys": keys, "movements": main.movements,
                      "status": "ready", "error": None}  # fmt: skip
            log.info("piece %s read (%d readings)", piece_id, len(readings))
        except Unreadable as e:
            result = {"status": "failed", "error": unreadable_message(e.quality, photos=photos)}
            log.info("piece %s unreadable: %s", piece_id, e.quality)
        except RecognitionError as e:
            result = {"status": "failed", "error": str(e)}
        except Exception:
            if self.stopping:
                return
            log.exception("recognition of piece %s failed", piece_id)
            result = {"status": "failed", "error": "Something went wrong while reading this file."}

        # 3. Save: a fresh, short transaction, and only if the piece is still waiting for this result
        with self.sessions() as s:
            piece = s.get(Piece, piece_id)
            if not piece or piece.status != "reading":
                return  # deleted or restarted meanwhile: this result is stale
            for field, value in result.items():
                setattr(piece, field, value)
            s.commit()

    def _reread(self, piece_id: str) -> None:
        """Read a PDF again at the resolutions other than the first; keep them as extra readings.
        The score already shown stays as it is, so the user's choices still fit it."""
        # 1. Read
        with self.sessions() as s:
            piece = s.get(Piece, piece_id)
            if not piece or not piece.rereading:
                return
            key, movements = piece.original_key, piece.movements

        # 2. Work, no session
        data = self.blobs.get(key)
        folder = key.rsplit("/", 1)[0]
        new_keys: list[str] | None = None  # None: leave reading_keys as they are
        try:
            got = self.reader(self.settings, data, ".pdf", tuple(self.settings.omr_dpis[1:]))
            if self.stopping:
                return
            new_keys = []
            for r in got:
                if r.movements != movements:
                    continue  # a reading that split the piece differently can't be combined bar by bar
                k = f"{folder}/reading-{r.dpi}.mxl"
                self.blobs.put(k, r.mxl, "application/vnd.recordare.musicxml")
                new_keys.append(k)
            error = None if new_keys else "Reading it again didn't give another usable version."
        except RecognitionError as e:
            error = str(e)
        except Exception:
            if self.stopping:
                return
            log.exception("reading piece %s again failed", piece_id)
            error = "Something went wrong while reading this file again."

        # 3. Save
        with self.sessions() as s:
            piece = s.get(Piece, piece_id)
            if not piece or not piece.rereading:
                return
            if new_keys is not None:
                piece.reading_keys = new_keys
            piece.error = error
            piece.rereading = False
            s.commit()
