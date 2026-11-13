"""Import the music library of the original app (SheetMusicHelper) into Rosette.

    pnpm import-legacy ~/Documents/Projects/SheetMusicHelper            # preview (from the repository root)
    pnpm import-legacy ~/Documents/Projects/SheetMusicHelper --apply    # import

The old folder is only read. For each piece in its music-library/ it copies the original file, the score, the
other readings, the fingering choices, the title and composer, the book it came from and when it was added and
last opened. Pieces already imported (same file name and size) are skipped, so it can be run again safely.
Removed pieces (music-library/_removed) are left out.

Then its practice log (practice-log.json): every session, with practice on the Tabs page linked to the imported
piece, and the daily goal. Sessions already imported (same id) are skipped.

Then its practice books (books/ with books.json): each PDF with its title, short name, page count, built-in
exercise list and the user's own exercises, keeping its id (so practice log entries for "segovia" still match).
Books already imported (same id) are skipped.

Then its saved recordings (recordings/: a WAV and its rating each), linked to the imported pieces, keeping their
ids. Recordings already imported are skipped; removed ones (recordings/_removed) are left out.
"""

import argparse
import json
import mimetypes
import sys
from dataclasses import dataclass, field
from pathlib import Path

from sqlalchemy import select

from ..auth import LOCAL_USER
from ..config import Settings, get_settings
from ..db import Database, migrate
from ..models import Book, Piece, PracticeSession, Recording, UserPrefs, new_id, now_ms
from ..storage import BlobStore, open_blob_store

SCORE_TYPES = {".mxl": "application/vnd.recordare.musicxml", ".musicxml": "application/xml", ".xml": "application/xml"}


@dataclass
class Report:
    imported: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)  # already there
    problems: list[str] = field(default_factory=list)
    sessions: int = 0  # practice sessions imported
    sessions_skipped: int = 0
    sessions_linked: int = 0  # sessions on the Tabs page linked to an imported piece
    books: list[str] = field(default_factory=list)
    books_skipped: int = 0
    recordings: int = 0
    recordings_skipped: int = 0


def _int(v) -> int | None:
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def import_library(old_root: Path, settings: Settings, user_id: str = LOCAL_USER.id, apply: bool = False) -> Report:
    lib = Path(old_root).expanduser() / "music-library"
    if not lib.is_dir():
        raise SystemExit(f"No music-library folder in {old_root}")
    db = Database(settings)
    migrate(db.engine)
    blobs: BlobStore = open_blob_store(settings)
    rep = Report()
    with db.sessions() as s:
        have = {(p.original_name, p.original_size) for p in s.scalars(select(Piece).where(Piece.user_id == user_id))}
        for folder in sorted(lib.iterdir(), key=lambda f: f.name.lower()):
            meta_file = folder / "piece.json"
            if folder.name.startswith(("_", ".")) or not meta_file.is_file():
                continue
            try:
                meta = json.loads(meta_file.read_text())
                original = folder / Path(meta["original"]).name
                score = folder / Path(meta["score"]).name
                if not original.is_file() or not score.is_file():
                    rep.problems.append(f"{folder.name}: files missing")
                    continue
                data = original.read_bytes()
                if (original.name, len(data)) in have:
                    rep.skipped.append(meta.get("title") or folder.name)
                    continue
                readings = [folder / Path(a).name for a in (meta.get("alternates") or [])]
                readings = [r for r in readings if r.is_file()]
                if apply:
                    pid = new_id()
                    base = f"users/{user_id}/pieces/{pid}"
                    ext = original.suffix.lower()
                    original_key = f"{base}/original{ext}"
                    blobs.put(original_key, data, mimetypes.guess_type(original.name)[0] or "application/octet-stream")
                    if score.resolve() == original.resolve():
                        score_key = original_key  # a MusicXML upload is its own score
                    else:
                        score_key = f"{base}/score{score.suffix.lower()}"
                        blobs.put(
                            score_key, score.read_bytes(), SCORE_TYPES.get(score.suffix.lower(), "application/xml")
                        )
                    reading_keys = []
                    for r in readings:
                        key = f"{base}/reading-{r.stem.split('-')[-1]}.mxl"
                        blobs.put(key, r.read_bytes(), SCORE_TYPES[".mxl"])
                        reading_keys.append(key)
                    old_settings = meta.get("settings") if isinstance(meta.get("settings"), dict) else {}
                    extra = {k: meta[k] for k in ("videos", "tempo", "tempoText") if meta.get(k)}
                    source = {"importedFrom": "SheetMusicHelper", "folder": folder.name}
                    if isinstance(meta.get("book"), dict):
                        source["book"] = meta["book"]
                    s.add(
                        Piece(
                            id=pid,
                            user_id=user_id,
                            title=(meta.get("title") or folder.name)[:200],
                            composer=(meta.get("composer") or "")[:200],
                            original_name=original.name,
                            original_size=len(data),
                            original_key=original_key,
                            score_key=score_key,
                            reading_keys=reading_keys,
                            from_omr=bool(meta.get("fromOMR")),
                            movements=_int(meta.get("movements")) or 1,
                            status="ready",
                            created_at=_int(meta.get("added")) or now_ms(),
                            opened_at=_int(meta.get("opened")),
                            parts=_int(meta.get("parts")),
                            bars=_int(meta.get("bars")),
                            choices=meta.get("choices") if isinstance(meta.get("choices"), list) else None,
                            choices_at=_int(meta.get("choicesAt"))
                            or (_int(meta.get("opened")) if meta.get("choices") else None),
                            settings={"bpm": old_settings["bpm"]} if _int(old_settings.get("bpm")) else None,
                            source=source,
                            extra=extra or None,
                        )
                    )
                    s.commit()
                    have.add((original.name, len(data)))
                rep.imported.append(meta.get("title") or folder.name)
            except Exception as e:  # one broken piece shouldn't stop the rest
                s.rollback()
                rep.problems.append(f"{folder.name}: {e}")
        import_log(Path(old_root).expanduser(), s, user_id, apply, rep)
        import_books(Path(old_root).expanduser(), s, blobs, user_id, apply, rep)
        import_recordings(Path(old_root).expanduser(), s, blobs, user_id, apply, rep)
    db.engine.dispose()
    return rep


def _piece_for(exkey: str, pieces: list[Piece]) -> Piece | None:
    """Practice on the old Tabs page was keyed "tabs|tabhelper:v2:<score title or file name>|<part>"."""
    parts = exkey.split("|")
    if len(parts) < 2 or not parts[1].startswith("tabhelper:v2:"):
        return None
    name = parts[1][len("tabhelper:v2:") :].casefold()
    for p in pieces:
        if name in (p.original_name.casefold(), p.title.casefold(), (p.source or {}).get("folder", "").casefold()):
            return p
    return None


def import_log(root: Path, s, user_id: str, apply: bool, rep: Report) -> None:
    path = root / "practice-log.json"
    if not path.is_file():
        return
    log = json.loads(path.read_text())
    pieces = list(s.scalars(select(Piece).where(Piece.user_id == user_id)))
    for old in log.get("sessions") or []:
        if not isinstance(old, dict) or not old.get("id") or not old.get("day"):
            continue
        if s.get(PracticeSession, (user_id, str(old["id"]))):
            rep.sessions_skipped += 1
            continue
        data = dict(old)
        data.pop("owner", None)
        piece = _piece_for(str(old.get("exKey") or ""), pieces) if old.get("book") == "tabs" else None
        if piece:
            data["pieceId"] = piece.id
            data["itemId"] = "piece"
            data["exKey"] = "piece|" + piece.id + "|" + str(old.get("exKey", "")).split("|")[-1]
            rep.sessions_linked += 1
        rep.sessions += 1
        if apply:
            s.add(
                PracticeSession(
                    user_id=user_id,
                    id=str(old["id"]),
                    day=str(old["day"]),
                    item_id=str(data.get("itemId") or "")[:80],
                    book=str(old.get("book") or "")[:64],
                    piece_id=data.get("pieceId"),
                    seconds=int(old.get("seconds") or 0),
                    data=data,
                    updated_at=_int(old.get("updated")) or _int(old.get("start")) or now_ms(),
                )
            )
    goal = (log.get("settings") or {}).get("goalMin")
    if apply:
        if _int(goal) and not s.get(UserPrefs, user_id):
            s.add(UserPrefs(user_id=user_id, practice={"goalMin": goal}))
        s.commit()


def import_books(root: Path, s, blobs: BlobStore, user_id: str, apply: bool, rep: Report) -> None:
    from ..api.books import BOOK_ID, clean_exercises

    index = root / "books" / "books.json"
    if not index.is_file():
        return
    for old in json.loads(index.read_text()).get("books") or []:
        bid = str(old.get("id") or "")
        pdf = root / "books" / Path(str(old.get("file") or "")).name
        if not BOOK_ID.match(bid) or not pdf.is_file():
            if bid:
                rep.problems.append(f"book {bid}: file missing")
            continue
        if s.get(Book, (user_id, bid)):
            rep.books_skipped += 1
            continue
        rep.books.append(old.get("title") or bid)
        if not apply:
            continue
        data = pdf.read_bytes()
        key = f"users/{user_id}/books/{bid}.pdf"
        blobs.put(key, data, "application/pdf")
        template = old.get("template") if old.get("template") in ("segovia", "grades", "giuliani") else None
        s.add(
            Book(
                user_id=user_id,
                id=bid,
                title=str(old.get("title") or bid)[:200],
                short=str(old.get("short") or old.get("title") or bid)[:40],
                file_key=key,
                size=len(data),
                pages=_int(old.get("pages")),
                template=template,
                exercises=clean_exercises(old.get("exercises") or []),
                source={"importedFrom": "SheetMusicHelper", "file": pdf.name},
                created_at=_int(old.get("added")) or now_ms(),
            )
        )
    if apply:
        s.commit()


def import_recordings(root: Path, s, blobs: BlobStore, user_id: str, apply: bool, rep: Report) -> None:
    from ..api.recordings import REC_ID, RecordingMeta, clean_meta, is_wav

    folder = root / "recordings"
    if not folder.is_dir():
        return
    # the old app named pieces by their folder; imported pieces remember it
    by_folder = {
        (p.source or {}).get("folder"): p.id
        for p in s.scalars(select(Piece).where(Piece.user_id == user_id, Piece.deleted_at.is_(None)))
    }
    for meta_file in sorted(folder.glob("*.json")):
        rid, wav = meta_file.stem, meta_file.with_suffix(".wav")
        try:
            old = json.loads(meta_file.read_text())
            if not REC_ID.match(rid) or not wav.is_file():
                rep.problems.append(f"recording {rid}: audio missing")
                continue
            if s.get(Recording, (user_id, rid)):
                rep.recordings_skipped += 1
                continue
            data = wav.read_bytes()
            if not is_wav(data):
                rep.problems.append(f"recording {rid}: not a WAV file")
                continue
            m = RecordingMeta.model_validate({**old, "pieceId": None})
            rep.recordings += 1
            if not apply:
                continue
            key = f"users/{user_id}/recordings/{rid}.wav"
            blobs.put(key, data, "audio/wav")
            s.add(
                Recording(
                    user_id=user_id,
                    id=rid,
                    piece_id=by_folder.get(old.get("pieceId")),
                    title=m.title.strip() or "Recording",
                    name=m.name.strip(),
                    audio_key=key,
                    size=len(data),
                    duration=m.duration,
                    overall=m.scores.overall if m.scores else None,
                    meta=clean_meta(m),
                    created_at=_int(old.get("created")) or now_ms(),
                )
            )
        except Exception as e:
            rep.problems.append(f"recording {rid}: {e}")
    if apply:
        s.commit()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("old_root", type=Path, help="the SheetMusicHelper folder")
    ap.add_argument("--apply", action="store_true", help="import (without it, only show what would be imported)")
    args = ap.parse_args(argv)
    settings = get_settings()
    rep = import_library(args.old_root, settings, apply=args.apply)
    verb = "Imported" if args.apply else "Would import"
    print(f"{verb} {len(rep.imported)} pieces into {settings.data_dir}:")
    for t in rep.imported:
        print("  +", t)
    if rep.skipped:
        print(f"Already in Rosette ({len(rep.skipped)}): " + ", ".join(rep.skipped))
    for p in rep.problems:
        print("  ! " + p)
    if rep.sessions or rep.sessions_skipped:
        print(
            f"{verb} {rep.sessions} practice sessions ({rep.sessions_linked} linked to their pieces)"
            + (f"; {rep.sessions_skipped} already in Rosette" if rep.sessions_skipped else "")
        )
    if rep.books or rep.books_skipped:
        print(
            f"{verb} {len(rep.books)} practice books"
            + (": " + ", ".join(rep.books) if rep.books else "")
            + (f"; {rep.books_skipped} already in Rosette" if rep.books_skipped else "")
        )
    if rep.recordings or rep.recordings_skipped:
        print(
            f"{verb} {rep.recordings} recordings"
            + (f"; {rep.recordings_skipped} already in Rosette" if rep.recordings_skipped else "")
        )
    if not args.apply and (rep.imported or rep.sessions or rep.books or rep.recordings):
        print("Run again with --apply to import them.")
    return 1 if rep.problems else 0


if __name__ == "__main__":
    sys.exit(main())
