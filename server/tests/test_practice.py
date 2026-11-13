import json

from fastapi.testclient import TestClient

from rosette.main import create_app
from rosette.models import Piece
from rosette.tools.import_legacy import import_library


def sess(**kw):
    base = {
        "start": 1000, "day": "2026-11-13", "seconds": 125.4, "itemId": "free-scale", "book": "free", "kind": "scale",
        "title": "C major", "exKey": "free-scale|C", "bpms": [60], "maxBpm": 60, "takes": [], "note": "",
        "key": "C", "rh": "i m",
    }  # fmt: skip
    return {**base, **kw}


def test_save_list_replace_delete(client):
    r = client.put("/api/practice/sessions/abc123", json=sess())
    assert r.status_code == 200 and r.json()["seconds"] == 125 and r.json()["key"] == "C"  # extra fields kept
    client.put("/api/practice/sessions/abc123", json=sess(seconds=300, bpms=[60, 66], maxBpm=66))  # same id: replaced
    client.post("/api/practice/sessions/old000", json=sess(day="2026-11-01", title="Old"))  # sendBeacon posts
    got = client.get("/api/practice/sessions").json()
    assert [s["id"] for s in got] == ["old000", "abc123"]
    assert got[1]["seconds"] == 300 and got[1]["bpms"] == [60, 66] and got[1]["updated"]
    assert [s["id"] for s in client.get("/api/practice/sessions?since=2026-11-10").json()] == ["abc123"]
    assert client.delete("/api/practice/sessions/abc123").status_code == 204
    assert client.delete("/api/practice/sessions/abc123").status_code == 404


def test_rejects_bad_sessions(client):
    assert client.put("/api/practice/sessions/x!", json=sess()).status_code == 422
    assert client.put("/api/practice/sessions/abcd", json=sess(day="13/11/2026")).status_code == 422
    assert client.put("/api/practice/sessions/abcd", json=sess(seconds=-1)).status_code == 422
    assert client.get("/api/practice/sessions?since=yesterday").status_code == 422


def test_a_session_links_only_to_my_pieces(client):
    with client.app.state.db.sessions() as s:
        s.add(Piece(id="theirs", user_id="other", title="x", original_name="x.xml", original_size=1,
                    original_key="k", score_key="k", reading_keys=[]))  # fmt: skip
        s.commit()
    r = client.put("/api/practice/sessions/abcd", json=sess(pieceId="theirs", book="tabs"))
    assert r.json()["pieceId"] is None


def test_goal(client):
    assert client.get("/api/practice/settings").json() == {"goalMin": 30}
    assert client.put("/api/practice/settings", json={"goalMin": 45}).json() == {"goalMin": 45}
    assert client.get("/api/practice/settings").json() == {"goalMin": 45}
    assert client.put("/api/practice/settings", json={"goalMin": 0}).status_code == 422


def test_import_brings_the_practice_log_linked_to_pieces(settings, tmp_path):
    from test_library import make_old_library

    old = tmp_path / "SheetMusicHelper"
    make_old_library(old)
    log = {
        "settings": {"goalMin": 40},
        "sessions": [
            {"id": "s1", "start": 1, "day": "2026-11-10", "seconds": 200, "itemId": "tabs-song", "book": "tabs",
             "kind": "piece", "title": "Lágrima", "exKey": "tabs|tabhelper:v2:Lagrima.musicxml|P1", "bpms": [70],
             "maxBpm": 70, "takes": [], "note": "", "owner": "admin"},
            {"id": "s2", "start": 2, "day": "2026-11-11", "seconds": 300, "itemId": "seg-1", "book": "segovia",
             "kind": "scale", "title": "C major", "exKey": "seg-1|C||", "bpms": [60], "maxBpm": 60, "takes": [],
             "note": "slow", "updated": 5},
        ],
    }  # fmt: skip
    (old / "practice-log.json").write_text(json.dumps(log))
    rep = import_library(old, settings, apply=True)
    assert (rep.sessions, rep.sessions_linked) == (2, 1)
    assert import_library(old, settings, apply=True).sessions_skipped == 2
    with TestClient(create_app(settings)) as c:
        lag = next(p for p in c.get("/api/pieces").json() if p["title"] == "Lágrima")
        got = {s["id"]: s for s in c.get("/api/practice/sessions").json()}
        assert got["s1"]["pieceId"] == lag["id"] and got["s1"]["exKey"] == f"piece|{lag['id']}|P1"
        assert "owner" not in got["s1"]
        assert got["s2"]["note"] == "slow" and got["s2"].get("pieceId") is None
        assert c.get("/api/practice/settings").json() == {"goalMin": 40}
