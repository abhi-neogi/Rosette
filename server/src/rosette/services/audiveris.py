"""Finding and running Audiveris, the open-source optical music recognition (OMR) program.

Audiveris turns a PDF or image of sheet music into MusicXML. It's a separate program (Java), run as a
subprocess, so Rosette doesn't depend on its code (it's AGPL-licensed; see docs).
"""

import glob
import os
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from ..config import REPO_ROOT, Settings
from .quality import Quality, assess, sheets_of, unreadable_message

IMAGE_EXTS = {".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp"}


def find_audiveris(settings: Settings) -> str | None:
    """The Audiveris executable: the setting, then tools/ (scripts/setup-audiveris), then usual install places."""
    candidates = [
        settings.audiveris_path,
        str(REPO_ROOT / "tools" / "Audiveris.app" / "Contents" / "MacOS" / "Audiveris"),
        str(REPO_ROOT / "tools" / "audiveris" / "opt" / "audiveris" / "bin" / "Audiveris"),
        "/Applications/Audiveris.app/Contents/MacOS/Audiveris",
        shutil.which("audiveris") or "",
        shutil.which("Audiveris") or "",
        "/opt/audiveris/bin/Audiveris",
        r"C:\Program Files\Audiveris\Audiveris.exe",
    ]
    for c in candidates:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


class RecognitionError(Exception):
    """Recognition failed in a way the user should hear about (the message is shown to them)."""


class Unreadable(RecognitionError):
    """Audiveris ran, but no reading found enough of the music to be worth showing (see services/quality)."""

    def __init__(self, quality: Quality):
        super().__init__(unreadable_message(quality, photos=False))
        self.quality = quality


@dataclass
class Reading:
    dpi: int
    mxl: bytes  # compressed MusicXML
    movements: int  # Audiveris writes one file per movement (score.mvt1.mxl, ...); we keep the first
    quality: Quality | None = None  # how much of the music it found (None: not checked)


def read_score(settings: Settings, data: bytes, ext: str, dpis: tuple[int, ...] | None = None) -> list[Reading]:
    """Read a PDF or image once per resolution, in parallel. -> the readings that worked, best resolution first.

    Different resolutions misread different bars, so several readings are kept and the best version of
    each bar is chosen later (packages/core, mergeReadings).
    """
    exe = find_audiveris(settings)
    if not exe:
        raise RecognitionError("Audiveris isn't installed. Run scripts/setup-audiveris (see README).")
    ext = ext.lower()
    if ext not in IMAGE_EXTS:
        raise RecognitionError("Recognition needs a PDF or an image (PNG, JPG, TIFF).")
    dpis = tuple(dpis or settings.omr_dpis)
    if ext != ".pdf":
        dpis = dpis[:1]  # an image has one resolution

    with tempfile.TemporaryDirectory(prefix="rosette-omr-") as work:
        src = Path(work) / f"score{ext}"  # plain ASCII name avoids path quirks inside Audiveris
        src.write_bytes(data)

        def one(dpi: int) -> Reading | None:
            out = Path(work) / f"out{dpi}"
            out.mkdir()
            cmd = [
                exe, "-batch",
                "-option", f"org.audiveris.omr.image.ImageLoading.pdfResolution={dpi}",
                "-export", "-output", str(out), "--", str(src),
            ]  # fmt: skip
            try:
                subprocess.run(
                    cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=settings.omr_timeout_seconds
                )
            except subprocess.TimeoutExpired:
                return None
            files = sorted(glob.glob(str(out / "**" / "*.mxl"), recursive=True))
            if not files:
                return None
            mxl = Path(files[0]).read_bytes()
            omr = sorted(glob.glob(str(out / "**" / "*.omr"), recursive=True))
            sheets = sheets_of(Path(omr[0]).read_bytes()) if omr else None
            return Reading(dpi, mxl, len(files), assess(mxl, sheets))

        with ThreadPoolExecutor(len(dpis)) as pool:
            got = [r for r in pool.map(one, dpis) if r]
    if not got:
        raise Unreadable(Quality(pages=1))
    # only readings that found the music (a few scraps of a blurred photo are worse than nothing), then those
    # that found the same number of movements as the best of them
    good = [r for r in got if r.quality is None or r.quality.ok]
    if not good:
        raise Unreadable(max((r.quality for r in got if r.quality), key=lambda q: q.notes))
    return [r for r in good if r.movements == good[0].movements]
