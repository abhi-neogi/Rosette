import json

from fastapi.testclient import TestClient

from rosette.main import create_app
from rosette.tools.import_legacy import import_library

PDF = b"%PDF-1.4 a book"


def upload(client, data=PDF, **form):
    return client.post("/api/books", files={"file": ("Sor Studies.pdf", data)}, data=form)


def test_upload_list_file(client):
    r = upload(client, title="Sor · 12 Studies", short="Sor", pages="20")
    assert r.status_code == 201
    b = r.json()
    assert b["id"].startswith("b-") and (b["title"], b["short"], b["pages"], b["exercises"]) == (
        "Sor · 12 Studies",
        "Sor",
        20,
        [],
    )
    assert [x["id"] for x in client.get("/api/books").json()] == [b["id"]]
    f = client.get(f"/api/books/{b['id']}/file")
    assert f.status_code == 200 and f.content == PDF and f.headers["content-type"] == "application/pdf"
    assert upload(client).json()["title"] == "Sor Studies"  # the file name when no title is given


def test_only_pdfs(client):
    assert upload(client, data=b"<html>").status_code == 415


def test_exercises_are_checked(client):
    bid = upload(client).json()["id"]
    ex = [
        {"title": "Study 1", "page": "3", "kind": "study", "key": "C", "mode": "major"},
        {"title": ""},
        {"title": "<b>x</b>", "page": 99999, "kind": "evil", "key": "H", "count": 24, "group": "Op. 6"},
    ]
    got = client.patch(f"/api/books/{bid}", json={"exercises": ex, "title": "Renamed"}).json()
    assert got["title"] == "Renamed"
    assert [
        (e["title"], e["page"], e["kind"], e.get("key"), e.get("count"), e.get("group")) for e in got["exercises"]
    ] == [
        ("Study 1", 3, "study", "C", None, None),
        ("<b>x</b>", 5000, "study", None, 24, "Op. 6"),
    ]


def test_remove_restore_and_privacy(client):
    bid = upload(client).json()["id"]
    assert client.delete(f"/api/books/{bid}").status_code == 204
    assert client.get("/api/books").json() == []
    assert client.get(f"/api/books/{bid}/file").status_code == 404
    assert client.post(f"/api/books/{bid}/restore").status_code == 200
    assert client.get(f"/api/books/{bid}/file").status_code == 200
    assert client.get("/api/books/../secret/file").status_code == 404
    assert client.get("/api/books/NOPE/file").status_code == 404


def test_import_keeps_ids_templates_and_exercises(settings, tmp_path):
    from test_library import make_old_library

    old = tmp_path / "SheetMusicHelper"
    make_old_library(old)
    (old / "books").mkdir()
    (old / "books" / "segovia-scales.pdf").write_bytes(PDF)
    (old / "books" / "b-1234.pdf").write_bytes(PDF + b"2")
    (old / "books" / "books.json").write_text(json.dumps({"books": [
        {"id": "segovia", "title": "Segovia scales", "short": "Segovia", "file": "segovia-scales.pdf", "pages": 9,
         "template": "segovia", "exercises": [], "added": 5},
        {"id": "b-1234", "title": "Sor 12 Studies", "short": "Sor", "file": "b-1234.pdf", "pages": 20, "template": None,
         "exercises": [{"id": "x-1", "title": "Study 1", "page": 3, "kind": "study"}]},
        {"id": "gone", "title": "Missing", "file": "missing.pdf"},
    ]}))  # fmt: skip
    rep = import_library(old, settings, apply=True)
    assert rep.books == ["Segovia scales", "Sor 12 Studies"] and "book gone: file missing" in rep.problems
    assert import_library(old, settings, apply=True).books_skipped == 2
    with TestClient(create_app(settings)) as c:
        got = {b["id"]: b for b in c.get("/api/books").json()}
        assert got["segovia"]["template"] == "segovia" and got["segovia"]["pages"] == 9
        assert got["b-1234"]["exercises"][0]["title"] == "Study 1"
        assert c.get("/api/books/segovia/file").content == PDF
