import json
import time

from fastapi.testclient import TestClient

from rosette.main import create_app
from rosette.services.audiveris import Reading
from rosette.tools.import_legacy import import_library

XML = b'<?xml version="1.0"?><score-partwise version="3.1"><part-list/></score-partwise>'


def upload(client, name, data):
    return client.post("/api/pieces", files={"file": (name, data)})


def test_remove_and_restore(client):
    pid = upload(client, "a.xml", XML).json()["id"]
    assert client.delete(f"/api/pieces/{pid}").status_code == 204
    assert client.get(f"/api/pieces/{pid}").status_code == 404
    assert client.get("/api/pieces").json() == []
    assert client.delete(f"/api/pieces/{pid}").status_code == 404  # already removed
    # the same file can be added again as a new piece
    again = upload(client, "a.xml", XML)
    assert again.status_code == 201 and again.json()["id"] != pid
    r = client.post(f"/api/pieces/{pid}/restore")
    assert r.status_code == 200 and r.json()["id"] == pid
    assert len(client.get("/api/pieces").json()) == 2
    assert client.post(f"/api/pieces/{pid}/restore").status_code == 404  # not removed


def test_library_info(client):
    pid = upload(client, "b.xml", XML).json()["id"]
    p = client.patch(f"/api/pieces/{pid}", json={"parts": 2, "bars": 48}).json()
    assert (p["parts"], p["bars"], p["canReread"], p["rereading"]) == (2, 48, False, False)
    assert client.patch(f"/api/pieces/{pid}", json={"bars": -1}).status_code == 422


def wait(client, pid, cond, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        body = client.get(f"/api/pieces/{pid}").json()
        if cond(body):
            return body
        time.sleep(0.02)
    raise AssertionError("timed out")


def test_read_again_adds_readings_and_keeps_the_score(client):
    calls = []

    def reader(settings, data, ext, dpis=None):
        calls.append(dpis)
        if dpis is None:
            return [Reading(400, b"MAIN", 1)]  # an older piece: one reading only
        return [Reading(d, f"R{d}".encode(), 1) for d in dpis]

    client.app.state.recognizer.reader = reader
    pid = upload(client, "Old.pdf", b"%PDF old").json()["id"]
    p = wait(client, pid, lambda b: b["status"] == "ready")
    assert p["readings"] == 0 and p["canReread"] is True
    r = client.post(f"/api/pieces/{pid}/reread")
    assert r.status_code == 202 and r.json()["rereading"] is True
    p = wait(client, pid, lambda b: not b["rereading"])
    assert p["readings"] == 2 and p["canReread"] is False and p["status"] == "ready"
    assert calls == [None, (350, 300)]
    assert client.get(f"/api/pieces/{pid}/score").content == b"MAIN"
    assert client.get(f"/api/pieces/{pid}/readings/0").content == b"R350"
    assert client.post(f"/api/pieces/{pid}/reread").status_code == 409


def test_musicxml_cannot_be_read_again(client):
    pid = upload(client, "c.xml", XML).json()["id"]
    assert client.post(f"/api/pieces/{pid}/reread").status_code == 409


def make_old_library(root):
    lib = root / "music-library"
    a = lib / "Lagrima"
    a.mkdir(parents=True)
    (a / "Lagrima.musicxml").write_bytes(XML)
    (a / "piece.json").write_text(json.dumps({
        "title": "Lágrima", "composer": "Tárrega", "original": "Lagrima.musicxml", "score": "Lagrima.musicxml",
        "fromOMR": False, "movements": 1, "added": 1000, "opened": 2000, "parts": 1, "bars": 24,
        "choices": [{"locks": [], "pins": [], "assign": [["n1", 2]], "edits": [], "added": []}],
    }))  # fmt: skip
    b = lib / "Romance"
    b.mkdir()
    (b / "Romance.pdf").write_bytes(b"%PDF romance")
    (b / "score.mxl").write_bytes(b"MXL-MAIN")
    (b / "score-350.mxl").write_bytes(b"MXL-350")
    (b / "piece.json").write_text(json.dumps({
        "title": "Spanish Romance", "composer": "Anonymous", "original": "Romance.pdf", "score": "score.mxl",
        "fromOMR": True, "movements": 1, "added": 3000, "opened": 4000,
        "alternates": ["score-350.mxl", "score-300.mxl"],
        "book": {"name": "Spanish Music", "pages": "41-42"}, "settings": {"bpm": 60},
        "videos": [{"id": "abc"}], "choicesAt": 3500, "choices": [],
    }))  # fmt: skip
    gone = lib / "_removed" / "Old one"
    gone.mkdir(parents=True)
    (gone / "piece.json").write_text("{}")
    (lib / "Broken").mkdir()
    (lib / "Broken" / "piece.json").write_text('{"title": "Broken", "original": "nope.pdf", "score": "nope.mxl"}')


def test_import_from_the_original_app(settings, tmp_path):
    old = tmp_path / "SheetMusicHelper"
    make_old_library(old)
    preview = import_library(old, settings, apply=False)
    assert preview.imported == ["Lágrima", "Spanish Romance"]
    assert preview.problems == ["Broken: files missing"]

    rep = import_library(old, settings, apply=True)
    assert rep.imported == ["Lágrima", "Spanish Romance"]
    assert import_library(old, settings, apply=True).skipped == ["Lágrima", "Spanish Romance"]  # safe to run again

    with TestClient(create_app(settings)) as c:
        pieces = {p["title"]: p for p in c.get("/api/pieces").json()}
        assert set(pieces) == {"Lágrima", "Spanish Romance"}
        lag, rom = pieces["Lágrima"], pieces["Spanish Romance"]
        assert (lag["composer"], lag["parts"], lag["bars"], lag["openedAt"]) == ("Tárrega", 1, 24, 2000)
        assert c.get(f"/api/pieces/{lag['id']}/score").content == XML
        assert c.get(f"/api/pieces/{lag['id']}/edits").json()["choices"][0]["assign"] == [["n1", 2]]
        assert rom["fromOmr"] and rom["readings"] == 1 and rom["source"]["book"]["pages"] == "41-42"
        assert c.get(f"/api/pieces/{rom['id']}/score").content == b"MXL-MAIN"
        assert c.get(f"/api/pieces/{rom['id']}/readings/0").content == b"MXL-350"
        e = c.get(f"/api/pieces/{rom['id']}/edits").json()
        assert e["settings"] == {"bpm": 60} and e["choicesAt"] == 3500
    # the old folder was only read
    assert sorted(p.name for p in (old / "music-library" / "Romance").iterdir()) == [
        "Romance.pdf", "piece.json", "score-350.mxl", "score.mxl",
    ]  # fmt: skip
