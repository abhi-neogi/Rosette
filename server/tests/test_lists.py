from conftest import signed_up
from rosette.services.audiveris import Reading

XML = b'<?xml version="1.0"?><score-partwise version="3.1"><part-list/></score-partwise>'
PDF = b"%PDF-1.4 a piece"


def piece(client, name="a.xml"):
    return client.post("/api/pieces", files={"file": (name, XML)}).json()["id"]


def test_create_rename_order_and_remove(client):
    a = client.post("/api/lists", json={"name": "  Sor,   20 Studies "})
    assert a.status_code == 201 and a.json()["name"] == "Sor, 20 Studies"
    again = client.post("/api/lists", json={"name": "sor, 20 studies"})
    assert again.status_code == 200 and again.json()["id"] == a.json()["id"]  # the same name gives the same list
    b = client.post("/api/lists", json={"name": "Recital"}).json()
    assert [g["name"] for g in client.get("/api/lists").json()] == ["Sor, 20 Studies", "Recital"]
    assert client.post("/api/lists", json={"name": "   "}).status_code == 422
    assert client.patch(f"/api/lists/{b['id']}", json={"name": "Recital, May"}).json()["name"] == "Recital, May"
    got = client.put("/api/lists/order", json=[b["id"], "nope"]).json()
    assert [g["name"] for g in got] == ["Recital, May", "Sor, 20 Studies"]
    assert client.delete(f"/api/lists/{b['id']}").status_code == 204
    assert client.delete(f"/api/lists/{b['id']}").status_code == 404
    assert [g["name"] for g in client.get("/api/lists").json()] == ["Sor, 20 Studies"]


def test_move_pieces_between_lists(client):
    pid = piece(client)
    assert client.get(f"/api/pieces/{pid}").json()["listId"] is None
    g1 = client.post("/api/lists", json={"name": "One"}).json()["id"]
    g2 = client.post("/api/lists", json={"name": "Two"}).json()["id"]
    assert client.patch(f"/api/pieces/{pid}", json={"listId": g1}).json()["listId"] == g1
    assert client.patch(f"/api/pieces/{pid}", json={"title": "Renamed"}).json()["listId"] == g1  # left alone
    assert client.patch(f"/api/pieces/{pid}", json={"listId": g2}).json()["listId"] == g2
    assert client.patch(f"/api/pieces/{pid}", json={"listId": "missing"}).status_code == 404
    assert client.patch(f"/api/pieces/{pid}", json={"listId": None}).json()["listId"] is None
    client.patch(f"/api/pieces/{pid}", json={"listId": g2})
    client.delete(f"/api/lists/{g2}")  # its pieces stay, outside any list
    assert client.get(f"/api/pieces/{pid}").json()["listId"] is None


def test_split_book_pieces_go_in_a_list(client, app):
    app.state.recognizer.reader = lambda *a, **k: [Reading(400, b"MXL", 1)]  # no Audiveris needed
    g = client.post("/api/lists", json={"name": "Sor"}).json()["id"]
    form = {"title": "Study 1", "book": "Sor", "pages": "3-4", "listId": g}
    r = client.post("/api/pieces/from-book", files={"file": ("Study 1.pdf", PDF)}, data=form)
    assert r.status_code == 201 and r.json()["listId"] == g
    # added again into another list: the piece already there moves
    g2 = client.post("/api/lists", json={"name": "Other"}).json()["id"]
    r = client.post("/api/pieces/from-book", files={"file": ("Study 1.pdf", PDF)}, data={**form, "listId": g2})
    assert r.json()["existing"] and r.json()["listId"] == g2
    bad = client.post("/api/pieces/from-book", files={"file": ("Study 2.pdf", PDF)}, data={**form, "listId": "x"})
    assert bad.status_code == 404


def test_lists_are_private(app, client):
    g = client.post("/api/lists", json={"name": "Mine"}).json()["id"]
    with signed_up(app) as bob:
        assert bob.get("/api/lists").json() == []
        assert bob.patch(f"/api/lists/{g}", json={"name": "Theirs"}).status_code == 404
        assert bob.delete(f"/api/lists/{g}").status_code == 404
        pid = piece(bob, "b.xml")
        assert bob.patch(f"/api/pieces/{pid}", json={"listId": g}).status_code == 404
