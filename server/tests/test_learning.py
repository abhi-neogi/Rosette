"""The learning log: time spent learning pieces, kept apart from practice time."""

from conftest import signed_up
from rosette.models import Piece


def entry(**kw):
    return {"day": "2026-11-24", "minutes": 25, "title": "Sor, Op. 35 No. 1", **kw}


def test_add_list_change_delete(client):
    r = client.post("/api/learning", json=entry(note="  bars 1-8, fingering for the shifts "))
    assert r.status_code == 201
    e = r.json()
    assert (e["minutes"], e["title"], e["pieceId"]) == (25, "Sor, Op. 35 No. 1", None)
    assert e["note"] == "bars 1-8, fingering for the shifts"  # trimmed
    client.post("/api/learning", json=entry(day="2026-11-20", minutes=10))
    assert [x["day"] for x in client.get("/api/learning").json()] == ["2026-11-24", "2026-11-20"]  # newest first
    r = client.patch(f"/api/learning/{e['id']}", json={"minutes": 30, "note": "whole first page"})
    assert (r.json()["minutes"], r.json()["note"], r.json()["title"]) == (30, "whole first page", "Sor, Op. 35 No. 1")
    assert client.delete(f"/api/learning/{e['id']}").status_code == 204
    assert client.delete(f"/api/learning/{e['id']}").status_code == 404
    assert len(client.get("/api/learning").json()) == 1


def test_it_is_not_practice_time(client):
    client.post("/api/learning", json=entry())
    assert client.get("/api/practice/sessions").json() == []


def test_a_piece_of_mine_gives_its_title(client):
    with client.app.state.db.sessions() as s:
        for pid, owner in (("mine1", "local"), ("theirs", "other")):
            s.add(Piece(id=pid, user_id=owner, title="Study in C", original_name="x.xml", original_size=1,
                        original_key="k", score_key="k", reading_keys=[]))  # fmt: skip
        s.commit()
    r = client.post("/api/learning", json=entry(title="", pieceId="mine1")).json()
    assert (r["pieceId"], r["title"]) == ("mine1", "Study in C")
    assert client.post("/api/learning", json=entry(title="", pieceId="theirs")).status_code == 422
    assert client.post("/api/learning", json=entry(title="x", pieceId="theirs")).json()["pieceId"] is None


def test_bad_entries_are_refused(client):
    assert client.post("/api/learning", json=entry(day="24/11/2026")).status_code == 422
    assert client.post("/api/learning", json=entry(minutes=0)).status_code == 422
    assert client.post("/api/learning", json=entry(title="   ")).status_code == 422
    assert client.patch("/api/learning/nope", json={"minutes": 5}).status_code == 404


def test_each_person_sees_only_their_own(client, app, anon):
    client.post("/api/learning", json=entry())
    with signed_up(app) as bob:
        assert bob.get("/api/learning").json() == []
        theirs = client.get("/api/learning").json()[0]["id"]
        assert bob.delete(f"/api/learning/{theirs}").status_code == 404
    assert anon.get("/api/learning").status_code == 401
