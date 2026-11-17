import json
import struct

from conftest import admin_client, signed_up
from rosette.tools.import_legacy import import_library


def wav(n=2000, sr=8000) -> bytes:
    data = struct.pack(f"<{n}h", *[(i * 37) % 2000 - 1000 for i in range(n)])
    return (
        b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, sr, sr * 2, 2, 16)
        + b"data" + struct.pack("<I", len(data)) + data
    )  # fmt: skip


META = {
    "title": "Lágrima",
    "composer": "Tárrega",
    "name": "Slow run",
    "mode": "metronome",
    "bpm": 60,
    "bars": "bars 1–4",
    "barFrom": "1",
    "barTo": "4",
    "scores": {"overall": 88, "notes": 90, "timing": 85, "tone": 92, "label": "Good"},
    "metrics": {"expected": 20, "hit": 18, "missed": 1, "wrong": 1, "bpm": 60, "timingMean": -12},
    "barLevels": [["1", "good"], ["2", "fair"], ["3", "<script>"], ["4", "poor"]],
    "pointers": [{"title": "Rushing", "text": "Wait for the click.", "sev": 2}],
    "duration": 12,
    "evil": "dropped",
}


def save(client, meta=META, data=None):
    return client.post("/api/recordings", files={"file": ("take.wav", data or wav())}, data={"meta": json.dumps(meta)})


def test_me_has_the_admin_features(client):
    me = client.get("/api/me").json()
    assert me["role"] == "admin" and "rate_pieces" in me["features"]


def test_save_list_and_play(client):
    r = save(client)
    assert r.status_code == 201, r.text
    rec = r.json()
    assert (rec["title"], rec["name"], rec["mode"], rec["scores"]["overall"], rec["duration"]) == (
        "Lágrima",
        "Slow run",
        "metronome",
        88,
        12,
    )
    assert rec["barLevels"] == [["1", "good"], ["2", "fair"], ["4", "poor"]]  # unknown levels dropped
    assert "evil" not in rec and rec["pieceId"] is None
    assert [x["id"] for x in client.get("/api/recordings").json()] == [rec["id"]]
    audio = client.get(f"/api/recordings/{rec['id']}/audio")
    assert audio.status_code == 200 and audio.headers["accept-ranges"] == "bytes"
    # stored as Opus in WebM, not the WAV that was sent
    assert audio.headers["content-type"] == "audio/webm" and audio.content[:4] == b"\x1aE\xdf\xa3"
    assert rec["format"] == "opus" and rec["size"] == len(audio.content)


def test_audio_can_be_seeked(client):
    rid = save(client).json()["id"]
    full = client.get(f"/api/recordings/{rid}/audio").content
    part = client.get(f"/api/recordings/{rid}/audio", headers={"Range": "bytes=100-199"})
    assert part.status_code == 206 and part.content == full[100:200]
    assert part.headers["content-range"] == f"bytes 100-199/{len(full)}"
    tail = client.get(f"/api/recordings/{rid}/audio", headers={"Range": "bytes=-10"})
    assert tail.content == full[-10:]
    assert client.get(f"/api/recordings/{rid}/audio", headers={"Range": f"bytes={len(full)}-"}).status_code == 416


def test_browser_compressed_takes_are_accepted(client):
    from rosette.services.audio import wav_to_opus
    from test_audio import plucks

    webm, _ = wav_to_opus(plucks(2.0))
    r = client.post("/api/recordings", files={"file": ("take.webm", webm)}, data={"meta": json.dumps(META)})
    assert r.status_code == 201 and r.json()["format"] == "opus"
    assert client.get(f"/api/recordings/{r.json()['id']}/audio").content[:4] == b"\x1aE\xdf\xa3"


def test_only_wav_and_valid_ratings(client):
    assert save(client, data=b"ID3 an mp3").status_code == 415
    assert save(client, meta={**META, "scores": {"overall": 400}}).status_code == 422
    assert (
        client.post("/api/recordings", files={"file": ("t.wav", wav())}, data={"meta": "not json"}).status_code == 422
    )


def test_learning_session_keeps_each_pass(client):
    me = client.get("/api/me").json()
    assert "learning_mode" in me["features"]
    rec = save(client, meta={**META, "bars": "bars 1–16 · 3 passes", "passes": [72, None, 88]}).json()
    assert rec["passes"] == [72, None, 88]
    assert save(client).json()["passes"] == []  # a single take has none
    assert save(client, meta={**META, "passes": [101]}).status_code == 422
    assert save(client, meta={**META, "passes": [50] * 51}).status_code == 422


def test_rename_remove_restore(client):
    rid = save(client).json()["id"]
    assert client.patch(f"/api/recordings/{rid}", json={"name": "  Best yet "}).json()["name"] == "Best yet"
    assert client.delete(f"/api/recordings/{rid}").status_code == 204
    assert client.get("/api/recordings").json() == []
    assert client.get(f"/api/recordings/{rid}/audio").status_code == 404
    assert client.post(f"/api/recordings/{rid}/restore").status_code == 200
    assert client.get(f"/api/recordings/{rid}").json()["name"] == "Best yet"
    assert client.get("/api/recordings/..%2Fsecret").status_code == 404


def test_linked_to_my_pieces_only(client):
    xml = (
        b'<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>G</part-name></score-part>'
        b'</part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes><note>'
        b"<pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure>"
        b"</part></score-partwise>"
    )
    pid = client.post("/api/pieces", files={"file": ("x.musicxml", xml)}).json()["id"]
    a = save(client, meta={**META, "pieceId": pid}).json()
    b = save(client, meta={**META, "pieceId": "someone-elses"}).json()
    assert a["pieceId"] == pid and b["pieceId"] is None
    assert [x["id"] for x in client.get(f"/api/recordings?piece={pid}").json()] == [a["id"]]


def test_saving_needs_the_feature(client, app):
    save(client)  # the admin's recording
    with signed_up(app) as bob:
        assert bob.get("/api/me").json()["features"] == []
        r = save(bob)
        assert r.status_code == 403 and "Rate pieces" in r.json()["detail"]
        assert bob.get("/api/recordings").json() == []  # listing your own still works, and only yours
        # an admin grants the feature to Bob
        uid = bob.get("/api/me").json()["id"]
        assert client.patch(f"/api/admin/users/{uid}", json={"grants": ["rate_pieces", "nonsense"]}).json()[
            "grants"
        ] == ["rate_pieces"]
        assert save(bob).status_code == 201
        rid = bob.get("/api/recordings").json()[0]["id"]
        assert client.get(f"/api/recordings/{rid}/audio").status_code == 404  # not the admin's either


def test_import_old_recordings(settings, tmp_path):
    from test_library import make_old_library

    old = tmp_path / "SheetMusicHelper"
    make_old_library(old)
    rec = old / "recordings"
    (rec / "_removed").mkdir(parents=True)
    (rec / "20261111-121515-6ede21.wav").write_bytes(wav())
    (rec / "20261111-121515-6ede21.json").write_text(
        json.dumps(
            {**META, "pieceId": "Lagrima", "created": 1794400000000, "size": 4044, "id": "20261111-121515-6ede21"}
        )
    )
    (rec / "20261112-000000-aaaaaa.json").write_text(json.dumps(META))  # its audio is missing
    (rec / "_removed" / "20261109-185214-260131.json").write_text(json.dumps(META))
    rep = import_library(old, settings, apply=True)
    assert rep.recordings == 1 and "recording 20261112-000000-aaaaaa: audio missing" in rep.problems
    assert import_library(old, settings, apply=True).recordings_skipped == 1
    with admin_client(settings) as c:
        (got,) = c.get("/api/recordings").json()
        lagrima = next(p for p in c.get("/api/pieces").json() if p["title"] == "Lágrima")
        assert (
            got["id"] == "20261111-121515-6ede21"
            and got["pieceId"] == lagrima["id"]
            and got["created"] == 1794400000000
        )
        assert c.get(f"/api/recordings/{got['id']}/audio").content == wav()
