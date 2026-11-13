"""Import the music library of the original app (SheetMusicHelper) into Rosette.

    pnpm import-legacy ~/Documents/Projects/SheetMusicHelper            # preview (from the repository root)
    pnpm import-legacy ~/Documents/Projects/SheetMusicHelper --apply    # import

The old folder is only read. For each piece in its music-library/ it copies the original file, the score, the
other readings, the fingering choices, the title and composer, the book it came from and when it was added and
last opened. Pieces already imported (same file name and size) are skipped, so it can be run again safely.
Removed pieces (music-library/_removed) are left out.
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
from ..models import Piece, new_id, now_ms
from ..storage import BlobStore, open_blob_store

SCORE_TYPES = {".mxl": "application/vnd.recordare.musicxml", ".musicxml": "application/xml", ".xml": "application/xml"}


@dataclass
class Report:
    imported: list[str] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)  # already there
    problems: list[str] = field(default_factory=list)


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
    db.engine.dispose()
    return rep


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
    if not args.apply and rep.imported:
        print("Run again with --apply to import them.")
    return 1 if rep.problems else 0


if __name__ == "__main__":
    sys.exit(main())
