"""Whether a reading found the music on its pages, or only scraps of it.

Audiveris almost always writes *something*: on a blurred, dark or skewed photo it may find two staves out of
eight and a few notes, and that "piece" is worse than none (it can't be played or fixed bar by bar, and it hides
that the upload didn't work). So each reading is checked, and one that found too little is not used.

The limits come from the pieces read so far: every scanned PDF that read well had notes in nearly all its bars,
at least 10 bars and 55 notes a page; the failed photos had notes in about half their bars, 2 a page.
"""

import io
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, field

MIN_FILLED_BARS_PER_PAGE = 4
MIN_NOTES_PER_PAGE = 20
MIN_FILLED_SHARE = 0.7  # bars holding notes, of all bars


@dataclass
class Quality:
    pages: int
    bars: int = 0
    filled: int = 0  # bars with at least one note
    notes: int = 0
    empty_pages: list[int] = field(default_factory=list)  # 1-based pages where no music was found at all

    @property
    def ok(self) -> bool:
        if not self.notes:
            return False
        pages = max(1, self.pages - len(self.empty_pages))  # a blank or title page doesn't lower the average
        if self.filled < MIN_FILLED_BARS_PER_PAGE * pages or self.notes < MIN_NOTES_PER_PAGE * pages:
            return False
        return self.bars < 4 or self.filled >= MIN_FILLED_SHARE * self.bars


def _musicxml(mxl: bytes) -> ET.Element | None:
    try:
        with zipfile.ZipFile(io.BytesIO(mxl)) as z:
            names = [n for n in z.namelist() if not n.startswith("META-INF/") and n.endswith((".xml", ".musicxml"))]
            return ET.fromstring(z.read(names[0])) if names else None
    except (zipfile.BadZipFile, ET.ParseError, KeyError, IndexError):
        return None


def sheets_of(omr: bytes | None) -> tuple[int, list[int]] | None:
    """From Audiveris's project file (.omr): how many pages it was given, and those where it found no staves."""
    if not omr:
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(omr)) as z:
            book = ET.fromstring(z.read("book.xml"))
    except (zipfile.BadZipFile, ET.ParseError, KeyError):
        return None
    sheets = book.findall("sheet")
    empty = [
        int(s.get("number") or i + 1)
        for i, s in enumerate(sheets)
        if s.get("invalid") == "true" or not s.findall("page/system")
    ]
    return len(sheets), empty


def assess(mxl: bytes, sheets: tuple[int, list[int]] | None = None) -> Quality:
    root = _musicxml(mxl)
    if root is None:
        return Quality(pages=sheets[0] if sheets else 1)
    pages = 1
    q = Quality(pages=1)
    for part in root.findall("part")[:1]:  # the first part is enough to tell
        for m in part.findall("measure"):
            if any(p.get("new-page") == "yes" for p in m.findall("print")):
                pages += 1
            q.bars += 1
            n = sum(1 for el in m.findall("note") if el.find("rest") is None and el.find("grace") is None)
            q.notes += n
            q.filled += n > 0
    if sheets:
        q.pages, q.empty_pages = max(sheets[0], 1), sheets[1]
    else:
        q.pages = pages
    return q


def unreadable_message(q: Quality, photos: bool) -> str:
    """What to tell the user when no reading was good enough."""
    if q.empty_pages and len(q.empty_pages) < q.pages:
        plural = "s" if len(q.empty_pages) > 1 else ""
        where = f"No music was found on page{plural} {_list(q.empty_pages)}, and too little on the rest."
    elif not q.notes:
        where = "No music could be found in it."
    else:
        where = "Only a little of the music could be made out, so the piece would be mostly wrong."
    tip = (
        "Try photos that are sharp, taken straight on in good even light, with the page flat and filling the frame, "
        "or upload a PDF of the score."
        if photos
        else "A clearer scan (at least 300 dpi, straight and high-contrast) or another edition usually reads better."
    )
    return f"This upload could not be read. {where} {tip}"


def _list(nums: list[int]) -> str:
    s = [str(n) for n in nums]
    return s[0] if len(s) == 1 else ", ".join(s[:-1]) + " and " + s[-1]
