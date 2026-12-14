import time

import pytest
from fastapi.testclient import TestClient

from conftest import ADMIN_PASSWORD, admin_client
from rosette.main import create_app
from rosette.models import Piece
from rosette.services.audiveris import Reading, RecognitionError

XML = b'<?xml version="1.0"?><score-partwise version="3.1"><part-list/></score-partwise>'


def fake_reader(settings, data, ext, dpis=None):
    assert data.startswith(b"%PDF")
    return [Reading(400, b"MXL-400", 1), Reading(350, b"MXL-350", 1), Reading(300, b"MXL-300", 1)]


def failing_reader(settings, data, ext, dpis=None):
    raise RecognitionError("Audiveris couldn't read any music from this file.")


def wait_until_done(client, pid, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        body = client.get(f"/api/pieces/{pid}").json()
        if body["status"] != "reading":
            return body
        time.sleep(0.02)
    raise AssertionError("recognition did not finish")


def upload(client, name, data):
    return client.post("/api/pieces", files={"file": (name, data)})


def test_musicxml_is_ready_at_once(client):
    r = upload(client, "Lagrima.musicxml", XML)
    assert r.status_code == 201
    p = r.json()
    assert p["status"] == "ready" and p["title"] == "Lagrima" and p["fromOmr"] is False
    s = client.get(f"/api/pieces/{p['id']}/score")
    assert s.status_code == 200 and s.content == XML


def test_pdf_is_read_in_the_background_with_every_reading_kept(client):
    client.app.state.recognizer.reader = fake_reader
    r = upload(client, "Adelita.pdf", b"%PDF-1.4 fake")
    assert r.status_code == 201 and r.json()["status"] == "reading"
    p = wait_until_done(client, r.json()["id"])
    assert p["status"] == "ready" and p["readings"] == 2 and p["fromOmr"] is True
    assert client.get(f"/api/pieces/{p['id']}/score").content == b"MXL-400"
    assert client.get(f"/api/pieces/{p['id']}/readings/0").content == b"MXL-350"
    assert client.get(f"/api/pieces/{p['id']}/readings/1").content == b"MXL-300"
    assert client.get(f"/api/pieces/{p['id']}/readings/2").status_code == 404


def test_score_is_not_served_before_it_is_ready(client):
    client.app.state.recognizer.reader = lambda *a: time.sleep(0.3) or fake_reader(*a)
    pid = upload(client, "Slow.pdf", b"%PDF slow").json()["id"]
    assert client.get(f"/api/pieces/{pid}/score").status_code == 409
    wait_until_done(client, pid)


def test_failed_recognition_says_why_and_the_file_can_be_tried_again(client):
    client.app.state.recognizer.reader = failing_reader
    pid = upload(client, "Blank.pdf", b"%PDF blank").json()["id"]
    p = wait_until_done(client, pid)
    assert p["status"] == "failed" and "couldn't read" in p["error"]
    again = upload(client, "Blank.pdf", b"%PDF blank")
    assert again.status_code == 201 and again.json()["id"] != pid


def test_the_same_file_again_opens_the_existing_piece(client):
    first = upload(client, "Romance.mxl", b"PK zip").json()
    second = upload(client, "Romance.mxl", b"PK zip")
    assert second.status_code == 200
    assert second.json()["id"] == first["id"] and second.json()["existing"] is True


@pytest.mark.parametrize("name", ["notes.txt", "song.mp3", "noext"])
def test_refuses_other_file_types(client, name):
    assert upload(client, name, b"data").status_code == 415


def test_refuses_empty_and_too_large_files(settings):
    settings.max_upload_mb = 1
    with admin_client(settings) as c:
        assert upload(c, "big.pdf", b"%PDF" + b"x" * (1 << 20)).status_code == 413
        assert upload(c, "empty.pdf", b"").status_code == 400


def test_file_names_cannot_reach_outside_the_store(client):
    p = upload(client, "../../etc/passwd.xml", XML).json()
    assert p["originalName"] == "passwd.xml"
    with client.app.state.db.sessions() as s:
        piece = s.get(Piece, p["id"])
    assert piece.original_key == f"users/local/pieces/{p['id']}/original.xml"


def test_rename_and_open(client):
    pid = upload(client, "a.xml", XML).json()["id"]
    r = client.patch(f"/api/pieces/{pid}", json={"title": "Estudio en Mi menor", "composer": "Tárrega", "opened": True})
    assert r.status_code == 200
    body = r.json()
    assert body["title"] == "Estudio en Mi menor" and body["composer"] == "Tárrega" and body["openedAt"]
    assert client.patch(f"/api/pieces/{pid}", json={"title": ""}).status_code == 422


def test_list_puts_recently_opened_first(client):
    a = upload(client, "a.xml", XML).json()["id"]
    b = upload(client, "b.xml", XML + b" ").json()["id"]
    client.patch(f"/api/pieces/{a}", json={"opened": True})
    assert [p["id"] for p in client.get("/api/pieces").json()] == [a, b]


def test_other_users_pieces_are_invisible(client):
    with client.app.state.db.sessions() as s:
        key = "users/someone-else/pieces/theirs/original.xml"
        s.add(
            Piece(id="theirs", user_id="someone-else", title="x", original_name="x.xml", original_size=1,
                  original_key=key, score_key=key, reading_keys=[])
        )  # fmt: skip
        s.commit()
    assert client.get("/api/pieces/theirs").status_code == 404
    assert client.get("/api/pieces/theirs/score").status_code == 404
    assert all(p["id"] != "theirs" for p in client.get("/api/pieces").json())


def test_unfinished_recognition_resumes_after_a_restart(settings):
    with admin_client(settings) as c:
        c.app.state.recognizer.reader = lambda *a: time.sleep(10)  # never finishes before shutdown
        pid = upload(c, "Interrupted.pdf", b"%PDF x").json()["id"]
    app = create_app(settings)
    app.state.recognizer.reader = fake_reader
    with TestClient(app) as c:
        c.post("/api/auth/login", json={"username": "admin", "password": ADMIN_PASSWORD})
        assert wait_until_done(c, pid)["status"] == "ready"


def test_edits_are_saved_with_the_piece_and_the_newest_wins(client):
    pid = upload(client, "e.xml", XML).json()["id"]
    assert client.get(f"/api/pieces/{pid}/edits").json() == {"choices": None, "choicesAt": None, "settings": None}
    choices = [{"locks": [["n1", {"s": 2, "src": "note"}]], "pins": [], "assign": None, "edits": [], "added": []}]
    body = {"choices": choices, "choicesAt": 2000, "settings": {"style": "easy"}}
    r = client.put(f"/api/pieces/{pid}/edits", json=body)
    assert r.status_code == 200 and r.json()["choicesAt"] == 2000
    # an older save (another device, offline) doesn't replace it; settings alone can still change
    old = client.put(f"/api/pieces/{pid}/edits", json={"choices": [], "choicesAt": 1000})
    assert old.json()["choices"] == choices
    client.put(f"/api/pieces/{pid}/edits", json={"settings": {"style": "warm", "capo": 2}})
    got = client.get(f"/api/pieces/{pid}/edits").json()
    assert got["choices"] == choices and got["settings"] == {"style": "warm", "capo": 2}


def test_edits_are_private_and_limited_in_size(client):
    assert client.put("/api/pieces/nope/edits", json={"choices": []}).status_code == 404
    pid = upload(client, "f.xml", XML).json()["id"]
    big = {"choices": [{"x": "a" * (3 << 20)}]}
    assert client.put(f"/api/pieces/{pid}/edits", json=big).status_code == 413
