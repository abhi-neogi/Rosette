import json
import urllib.parse

import pytest

from conftest import signed_up
from rosette.services import imslp as I
from rosette.services.audiveris import Reading
from rosette.services.youtube import YouTube, YouTubeError, iso_secs, video_id

XML = b'<?xml version="1.0"?><score-partwise version="3.1"><part-list/></score-partwise>'
PDF = b"%PDF-1.4 lagrima"

WIKITEXT = """{{#fte:imslpwork
|Key = {{Key|E}}
|Year/Date of Composition = 1891
|Instrumentation = guitar
}}
*****FILES*****
===For Guitar (Tárrega)===
{{#fte:imslpfile
|File Name 1 = Lagrima_Tarrega.pdf
|File Description 1 = Complete Score
|Publisher Information = [[Antich y Tena]], [[Barcelona]]
|Image Type = Normal Scan
|Copyright = Public Domain
}}
{{#fte:imslpfile
|File Name 1 = Lagrima.mxl
|File Description 1 = MusicXML <small>(typeset)</small>
|Copyright = Creative Commons Attribution 4.0
|Image Type = Typeset
|File Name 2 = Lagrima_tab.pdf
|File Description 2 = Complete Score (tablature)
}}
===For Piano (arr)===
{{#fte:imslpfile
|File Name 1 = Lagrima_piano.pdf
|File Description 1 = Piano arrangement
|Image Type = Typeset
}}
"""


class FakeImslp:
    """Answers like IMSLP's MediaWiki API for a tiny catalogue (Tárrega's Lágrima and Adelita, a namesake)."""

    def __init__(self):
        self.calls = []
        self.download = PDF

    def __call__(self, url, headers, timeout):
        self.calls.append((url, headers))
        if not url.startswith(I.Imslp.API):
            assert headers.get("Cookie") == "imslpdisclaimeraccepted=yes"  # only after the person accepted
            return self.download if "Lagrima_Tarrega" in url else XML
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
        if q["action"] == "opensearch":
            return json.dumps([q["search"], ["Category:Tárrega, Francisco", "Category:Tarrega, Someone"]]).encode()
        if q.get("prop") == "categoryinfo":
            return self.pages(
                {t: {"categoryinfo": {"pages": 120 if "Francisco" in t else 0}} for t in q["titles"].split("|")}
            )
        if q.get("list") == "categorymembers":
            return json.dumps(
                {
                    "query": {
                        "categorymembers": [
                            {"title": "Lágrima (Tárrega, Francisco)"},
                            {"title": "Adelita (Tárrega, Francisco)"},
                            {"title": "Gran Jota (Tárrega, Francisco)"},
                        ]
                    }
                }
            ).encode()
        if q.get("prop") == "categories":
            return self.pages(
                {t: {"categories": [{"title": "x"}]} if "Gran Jota" not in t else {} for t in q["titles"].split("|")}
            )
        if q.get("list") == "search":
            return json.dumps(
                {"query": {"search": [{"title": "Lágrima (Tárrega, Francisco)"}, {"title": "Category:Tárrega"}]}}
            ).encode()
        if q.get("prop") == "revisions":
            return self.pages({q["titles"]: {"revisions": [{"*": WIKITEXT}]}})
        if q.get("generator") == "images":
            files = ["Lagrima_Tarrega.pdf", "Lagrima.mxl", "Lagrima_tab.pdf", "Lagrima_piano.pdf"]
            return self.pages(
                {"File:" + f: {"imageinfo": [{"url": "//imslp.org/images/" + f, "size": 1000}]} for f in files}
            )
        raise AssertionError("unexpected " + url)

    @staticmethod
    def pages(by_title):
        return json.dumps(
            {"query": {"pages": {str(i): {"title": t, **v} for i, (t, v) in enumerate(by_title.items())}}}
        ).encode()


@pytest.fixture
def fake(app):
    f = FakeImslp()
    app.state.sources["imslp"].fetch = f
    return f


def test_matching_helpers():
    assert I.fold("Tárrega, Francisco") == "tarrega francisco"
    assert I.words_match("lagrima", "Lágrima") and I.words_match("op 1", "Studies, Op.1")
    assert not I.words_match("op 1", "Studies, Op.10") and not I.words_match("no 1", "Op.1")
    assert I.title_matches("waltz", "Vals in E") and I.title_matches("lagrma", "Lágrima")
    assert I.edits("tarrega", "tarega", 2) == 1 and I.sound_key("tarrega") == I.sound_key("tarega")
    assert I.split_work_title("Lágrima (Tárrega, Francisco)") == ("Lágrima", "Tárrega, Francisco")
    assert I.display_name("Tárrega, Francisco") == "Francisco Tárrega"
    files = I.parse_files(WIKITEXT)
    assert [(f["name"], f["guitar"], f["license"]) for f in files][:2] == [
        ("Lagrima_Tarrega.pdf", True, "Public Domain"),
        ("Lagrima.mxl", True, "Creative Commons Attribution 4.0"),
    ]
    assert files[0]["edition"] == "Antich y Tena, Barcelona" and files[1]["description"] == "MusicXML (typeset)"


def test_search_by_composer_and_title(client, fake):
    r = client.get("/api/search", params={"artist": "tarrega"}).json()
    assert [c["name"] for c in r["composers"]] == ["Francisco Tárrega"]  # the namesake with no works is left out
    assert [w["title"] for w in r["works"]] == ["Adelita", "Lágrima"]  # guitar works only, sorted
    r = client.get("/api/search", params={"artist": "tarrega", "guitar": "0"}).json()
    assert len(r["works"]) == 3
    r = client.get("/api/search", params={"artist": "tarrega", "title": "lagrma"}).json()
    assert [w["title"] for w in r["works"]] == ["Lágrima"]  # a typo is fine
    r = client.get("/api/search", params={"title": "Lágrima"}).json()
    assert [w["composer"] for w in r["works"]] == ["Francisco Tárrega"]
    assert client.get("/api/search").status_code == 400


def test_work_files_sorted_easiest_first(client, fake):
    r = client.get("/api/search/work", params={"id": "Lágrima (Tárrega, Francisco)"}).json()
    assert [f["name"] for f in r["files"]] == [
        "Lagrima.mxl",
        "Lagrima_piano.pdf",
        "Lagrima_Tarrega.pdf",
        "Lagrima_tab.pdf",
    ]  # typeset, scan, tab last
    assert r["work"]["key"] == "E" and r["work"]["year"] == "1891" and r["accepted"] is False
    assert r["files"][0]["url"] == "https://imslp.org/images/Lagrima.mxl"


def test_import_needs_the_persons_own_acceptance(client, fake, app):
    body = {"work": "Lágrima (Tárrega, Francisco)", "file": "Lagrima_Tarrega.pdf"}
    r = client.post("/api/search/import", json=body)
    assert r.status_code == 400 and "disclaimer" in r.json()["detail"]
    assert not [c for c in fake.calls if "images/" in c[0]]  # nothing was downloaded
    app.state.recognizer.reader = lambda *a, **k: [Reading(400, b"MXL", 1)]  # don't run Audiveris
    r = client.post("/api/search/import", json={**body, "accept": True})
    assert r.status_code == 201
    p = r.json()
    assert (p["title"], p["composer"], p["status"]) == ("Lágrima", "Francisco Tárrega", "reading")
    assert p["source"] == {
        "id": "imslp",
        "work": "Lágrima (Tárrega, Francisco)",
        "file": "Lagrima_Tarrega.pdf",
        "page": "https://imslp.org/wiki/L%C3%A1grima_%28T%C3%A1rrega%2C_Francisco%29",
        "license": "Public Domain",
    }
    # accepted once: remembered; the same file again is the same piece
    assert client.get("/api/search/work", params={"id": body["work"]}).json()["accepted"] is True
    assert client.post("/api/search/import", json=body).status_code == 200
    # MusicXML is ready at once
    r = client.post("/api/search/import", json={**body, "file": "Lagrima.mxl"})
    assert r.json()["status"] == "ready"
    with signed_up(app) as bob:  # Bob hasn't accepted
        assert bob.get("/api/search/work", params={"id": body["work"]}).json()["accepted"] is False
        assert bob.post("/api/search/import", json=body).status_code == 400


def test_a_browser_check_page_is_explained(client, fake):
    fake.download = b"<!doctype html><html>Please verify"
    r = client.post(
        "/api/search/import",
        json={"work": "Lágrima (Tárrega, Francisco)", "file": "Lagrima_Tarrega.pdf", "accept": True},
    )
    assert r.status_code == 502 and "check in the browser" in r.json()["detail"]


def test_imslp_down(client, app):
    def down(url, headers, timeout):
        raise TimeoutError

    app.state.sources["imslp"].fetch = down
    r = client.get("/api/search", params={"artist": "sor"})
    assert r.status_code == 502 and "IMSLP didn't answer" in r.json()["detail"]


def test_people_index_is_off_unless_the_operator_turns_it_on(tmp_path):
    calls = []
    src = I.Imslp(tmp_path, fetch=lambda *a: calls.append(a) or b"{}")
    src.load_people()
    assert calls == [] and src.people is None


# ---------- YouTube ----------
def test_youtube_links_and_durations():
    for link in (
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3",
        "youtu.be/dQw4w9WgXcQ",
        "https://m.youtube.com/shorts/dQw4w9WgXcQ",
    ):
        assert video_id(link) == "dQw4w9WgXcQ"
    assert video_id("https://vimeo.com/1") is None and iso_secs("PT1H2M3S") == 3723


def test_youtube_info_and_search(client, app, tmp_path):
    seen = []

    def fetch(url):
        seen.append(url)
        if "oembed" in url:
            return {"title": "Lágrima – Tárrega", "author_name": "A Guitarist"}
        if "/search?" in url:
            return {
                "items": [
                    {"id": {"videoId": "dQw4w9WgXcQ"}, "snippet": {"title": "L&aacute;grima", "channelTitle": "Ch"}}
                ]
            }
        return {
            "items": [
                {"id": "dQw4w9WgXcQ", "contentDetails": {"duration": "PT2M10S"}, "statistics": {"viewCount": "42"}}
            ]
        }

    app.state.youtube = YouTube(tmp_path, fetch=fetch)
    r = client.get("/api/youtube/info", params={"url": "https://youtu.be/dQw4w9WgXcQ"}).json()
    assert r == {
        "id": "dQw4w9WgXcQ",
        "title": "Lágrima – Tárrega",
        "channel": "A Guitarist",
        "thumb": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
    }
    assert client.get("/api/youtube/info", params={"url": "nope"}).status_code == 400
    assert client.get("/api/find/options").json() == {"youtubeSearch": False}
    assert "isn't set up" in client.get("/api/youtube/search", params={"q": "lagrima"}).json()["detail"]
    app.state.youtube = YouTube(tmp_path, api_key="k", fetch=fetch)
    (v,) = client.get("/api/youtube/search", params={"q": "lagrima"}).json()
    assert (v["title"], v["duration"], v["views"]) == ("Lágrima", 130, 42)
    n = len(seen)
    client.get("/api/youtube/search", params={"q": "Lagrima"})
    assert len(seen) == n  # cached


def test_youtube_errors(tmp_path):
    import urllib.error

    def forbidden(url):
        raise urllib.error.HTTPError(url, 401, "no", {}, None)

    with pytest.raises(YouTubeError, match="doesn't allow"):
        YouTube(tmp_path, fetch=forbidden).info("dQw4w9WgXcQ")


def test_piece_videos(client):
    pid = client.post("/api/pieces", files={"file": ("x.musicxml", XML)}).json()["id"]
    body = [{"id": "dQw4w9WgXcQ", "title": "Lágrima", "channel": "Ch", "taps": [[4, 12.5], [0, 10.0]]},
            {"id": "dQw4w9WgXcQ", "title": "dup"}]  # fmt: skip
    r = client.put(f"/api/pieces/{pid}/videos", json=body).json()
    assert r["videos"] == [
        {
            "id": "dQw4w9WgXcQ",
            "title": "Lágrima",
            "channel": "Ch",
            "thumb": "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
            "taps": [[0, 10.0], [4, 12.5]],
        }
    ]
    assert client.get(f"/api/pieces/{pid}").json()["videos"][0]["taps"] == [[0, 10.0], [4, 12.5]]
    assert client.put(f"/api/pieces/{pid}/videos", json=[{"id": "<script>"}]).status_code == 422


# ---------- Split a book ----------
def test_pieces_from_a_book(client, app):
    app.state.recognizer.reader = lambda *a, **k: [Reading(400, b"MXL", 1)]
    form = {"title": "Study No. 1", "composer": "Fernando Sor", "book": "Sor · 20 Studies", "pages": "3-4"}
    r = client.post("/api/pieces/from-book", files={"file": ("Study No. 1.pdf", PDF)}, data=form)
    assert r.status_code == 201
    p = r.json()
    assert (p["title"], p["composer"], p["source"], p["status"]) == (
        "Study No. 1", "Fernando Sor", {"book": {"name": "Sor · 20 Studies", "pages": "3-4"}}, "reading")  # fmt: skip
    assert client.post("/api/pieces/from-book", files={"file": ("Study No. 1.pdf", PDF)}, data=form).json()["existing"]
    assert client.post("/api/pieces/from-book", files={"file": ("x.pdf", b"not a pdf")}).status_code == 415
    assert (
        client.post("/api/pieces/from-book", files={"file": ("y.pdf", PDF)}, data={"pages": "evil"}).status_code == 422
    )
    with signed_up(app) as bob:  # a special feature: admins for now
        r = bob.post("/api/pieces/from-book", files={"file": ("z.pdf", PDF)})
        assert r.status_code == 403 and "Split a book" in r.json()["detail"]


def test_known_guitar_composers_without_accents(tmp_path):
    """IMSLP's own name search needs exact accents ("Tárrega"); Rosette's list of guitar composers doesn't."""
    fake = FakeImslp()

    def fetch(url, headers, timeout):
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
        if q["action"] == "opensearch":
            return json.dumps([q["search"], []]).encode()  # IMSLP finds nothing for "Tarega"
        return fake(url, headers, timeout)

    src = I.Imslp(tmp_path, fetch=fetch)
    (c,) = src.find_composers("tarega")
    assert (c["name"], c["fuzzy"]) == ("Francisco Tárrega", True)
    assert src.find_composers("Francisco Tarrega")[0]["fuzzy"] is False
