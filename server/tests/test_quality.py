"""Readings that found only scraps of the music are not used, and the user is told what to try instead."""

import io
import subprocess
import zipfile
from pathlib import Path

import pytest

from rosette.services import audiveris
from rosette.services.audiveris import Unreadable, read_score
from rosette.services.quality import Quality, assess, sheets_of, unreadable_message
from test_pieces import upload, wait_until_done

NOTE = "<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>"
REST = "<note><rest/><duration>4</duration></note>"
ATTRS = "<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>"


def mxl(pages: list[tuple[int, int]], notes_per_bar: int = 4) -> bytes:
    """A compressed MusicXML score: per page, (bars with notes, empty bars)."""
    bars, n = [], 0
    for p, (filled, empty) in enumerate(pages):
        for i in range(filled + empty):
            n += 1
            head = '<print new-page="yes"/>' if p and not i else ""
            if n == 1:
                head += ATTRS
            body = NOTE * notes_per_bar if i < filled else REST
            bars.append(f'<measure number="{n}">{head}{body}</measure>')
    xml = f'<score-partwise version="3.1"><part-list/><part id="P1">{"".join(bars)}</part></score-partwise>'
    return zipped({"score.xml": xml, "META-INF/container.xml": "<container/>"})


def omr(systems_per_sheet: list[int]) -> bytes:
    sheets = "".join(
        f'<sheet number="{i + 1}"><page>{"<system/>" * s}</page></sheet>' if s else f'<sheet number="{i + 1}"/>'
        for i, s in enumerate(systems_per_sheet)
    )
    return zipped({"book.xml": f"<book>{sheets}</book>"})


def zipped(files: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in files.items():
            z.writestr(name, text)
    return buf.getvalue()


def test_a_well_read_score_passes():
    q = assess(mxl([(16, 0), (14, 1)]), sheets_of(omr([5, 5])))
    assert q.ok and (q.pages, q.bars, q.filled, q.notes) == (2, 31, 30, 120)


def test_a_short_one_page_piece_passes():
    assert assess(mxl([(10, 0)], notes_per_bar=6)).ok


def test_scraps_of_three_photographed_pages_fail():
    # what the blurred photos gave: 13 bars over 3 pages, notes in about half of them
    q = assess(mxl([(3, 2), (3, 3), (1, 1)]), sheets_of(omr([2, 5, 2])))
    assert not q.ok and q.pages == 3


def test_a_reading_with_no_notes_fails():
    assert not assess(mxl([(0, 8)])).ok
    assert not assess(b"not a zip").ok


def test_mostly_empty_bars_fail_even_with_enough_notes():
    assert not assess(mxl([(12, 20)], notes_per_bar=8)).ok


def test_a_blank_page_does_not_count_against_the_rest():
    q = assess(mxl([(14, 0)], notes_per_bar=4), sheets_of(omr([0, 6])))
    assert q.ok and q.empty_pages == [1]


def test_the_message_names_the_empty_pages_and_suits_photos_or_scans():
    q = Quality(pages=3, bars=4, filled=2, notes=8, empty_pages=[1, 3])
    photos = unreadable_message(q, photos=True)
    assert photos.startswith("This upload could not be read.")
    assert "pages 1 and 3" in photos and "upload a PDF" in photos
    assert "scan" in unreadable_message(q, photos=False)
    assert "No music could be found" in unreadable_message(Quality(pages=1), photos=True)


@pytest.fixture
def fake_audiveris(monkeypatch, tmp_path):
    """read_score with Audiveris replaced: each run writes the score and book given for its resolution."""
    outputs: dict[int, tuple[bytes, bytes]] = {}
    monkeypatch.setattr(audiveris, "find_audiveris", lambda s: "/bin/audiveris")

    def run(cmd, **kw):
        dpi = int(next(a for a in cmd if "pdfResolution=" in a).rsplit("=", 1)[1])
        out = Path(cmd[cmd.index("-output") + 1])
        if dpi in outputs:
            (out / "score.mxl").write_bytes(outputs[dpi][0])
            (out / "score.omr").write_bytes(outputs[dpi][1])
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(audiveris.subprocess, "run", run)
    return outputs


def test_read_score_keeps_only_the_readings_that_found_the_music(settings, fake_audiveris):
    fake_audiveris[400] = (mxl([(3, 2)]), omr([2]))
    fake_audiveris[350] = (mxl([(16, 0)]), omr([5]))
    fake_audiveris[300] = (mxl([(15, 1)]), omr([5]))
    got = read_score(settings, b"%PDF", ".pdf")
    assert [r.dpi for r in got] == [350, 300] and all(r.quality and r.quality.ok for r in got)


def test_read_score_says_when_nothing_was_readable(settings, fake_audiveris):
    fake_audiveris[400] = (mxl([(3, 2), (1, 4)]), omr([2, 0]))
    fake_audiveris[350] = (mxl([(2, 2), (1, 4)]), omr([2, 0]))
    with pytest.raises(Unreadable) as e:
        read_score(settings, b"%PDF", ".pdf")
    assert e.value.quality.empty_pages == [2] and e.value.quality.notes == 16  # the best of the readings


def test_read_score_with_no_output_at_all(settings, fake_audiveris):
    with pytest.raises(Unreadable):
        read_score(settings, b"%PDF", ".pdf")


def test_photos_that_could_not_be_read_fail_with_advice_for_photos(client):
    def unreadable(*a, **k):
        raise Unreadable(Quality(pages=2, bars=5, filled=3, notes=12))

    client.app.state.recognizer.reader = unreadable
    r = client.post("/api/pieces", files={"file": ("Song.pdf", b"%PDF photos")}, data={"photos": "2"})
    p = wait_until_done(client, r.json()["id"])
    assert p["status"] == "failed" and p["source"] == {"photos": 2}
    assert p["error"].startswith("This upload could not be read.") and "photos" in p["error"]
    scan = wait_until_done(client, upload(client, "Scan.pdf", b"%PDF scan").json()["id"])
    assert scan["status"] == "failed" and "scan" in scan["error"] and scan["source"] is None
