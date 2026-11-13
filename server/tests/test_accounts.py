import json
import os

import pytest
from fastapi.testclient import TestClient

from conftest import ADMIN_PASSWORD, signed_up
from rosette import accounts
from rosette.config import Settings
from rosette.main import create_app

PDF = b"%PDF-1.4 a book"


def test_passwords_are_hashed_and_checked():
    h = accounts.hash_password("correct horse")
    assert h.startswith("pbkdf2_sha256$390000$") and "correct horse" not in h
    assert accounts.check_password("correct horse", h)
    assert not accounts.check_password("wrong", h) and not accounts.check_password("x", None)


def test_signed_out_requests_are_refused(anon):
    assert anon.get("/api/health").status_code == 200  # public
    assert anon.get("/api/auth/options").json() == {"google": False, "signup": True}
    for path in (
        "/api/me",
        "/api/pieces",
        "/api/books",
        "/api/recordings",
        "/api/practice/sessions",
        "/api/admin/users",
    ):
        assert anon.get(path).status_code == 401, path


def test_register_login_logout(anon):
    r = anon.post(
        "/api/auth/register",
        json={"username": "Alice", "email": "Alice@Example.com", "password": "alice-pass", "name": "Alice A."},
    )
    assert r.status_code == 200
    me = r.json()
    assert (me["username"], me["email"], me["name"], me["role"], me["features"]) == (
        "Alice",
        "alice@example.com",
        "Alice A.",
        "user",
        [],
    )
    cookie = r.headers["set-cookie"]
    assert "rosette_session=" in cookie and "HttpOnly" in cookie and "samesite=lax" in cookie.lower()
    assert anon.get("/api/me").json()["id"] == me["id"]
    assert anon.post("/api/auth/logout").status_code == 204
    assert anon.get("/api/me").status_code == 401
    # names are case-insensitive; email works too
    for ident in ("alice", "ALICE@example.com"):
        assert anon.post("/api/auth/login", json={"username": ident, "password": "alice-pass"}).status_code == 200
    bad = anon.post("/api/auth/login", json={"username": "alice", "password": "nope-nope"})
    assert bad.status_code == 400 and bad.json()["detail"] == "Wrong username or password."


@pytest.mark.parametrize(
    "body,error",
    [
        ({"username": "al", "password": "long-enough"}, "Username"),
        ({"username": "bob", "password": "short"}, "8 characters"),
        ({"username": "bob", "email": "not-an-email", "password": "long-enough"}, "email"),
        ({"username": "ADMIN", "password": "long-enough"}, "taken"),
    ],
)
def test_register_checks(anon, body, error):
    r = anon.post("/api/auth/register", json=body)
    assert r.status_code == 400 and error in r.json()["detail"]


def test_session_token_is_only_stored_hashed(client, app):
    token = client.cookies.get("rosette_session")
    with app.state.db.sessions() as db:
        rows = db.execute(accounts.select(accounts.AuthSession.token_hash)).scalars().all()
    assert token not in rows and accounts._hash(token) in rows
    # the phone apps will send it as a Bearer token
    with TestClient(app) as other:
        assert other.get("/api/me", headers={"Authorization": f"Bearer {token}"}).json()["username"] == "admin"


def test_too_many_wrong_passwords_wait(anon):
    for _ in range(8):
        anon.post("/api/auth/login", json={"username": "admin", "password": "guess-guess"})
    r = anon.post("/api/auth/login", json={"username": "admin", "password": ADMIN_PASSWORD})
    assert r.status_code == 400 and "Too many tries" in r.json()["detail"]


def test_master_admin_password_file(tmp_path):
    s = Settings(data_dir=tmp_path / "d", web_dist=tmp_path / "w", audiveris_path="", _env_file=None)
    with TestClient(create_app(s)):
        pass
    f = tmp_path / "d" / "admin-password.txt"
    assert oct(os.stat(f).st_mode & 0o777) == "0o600"
    password = f.read_text().split("password: ")[1].split()[0]
    with TestClient(create_app(s)) as c:  # not made again on the next start
        assert c.post("/api/auth/login", json={"username": "admin", "password": password}).json()["id"] == "local"


def test_profile_and_password(app):
    with signed_up(app, "carol", "carol-pass1", email="carol@example.com") as c:
        p = c.patch(
            "/api/me",
            json={"name": "Carol", "profile": {"level": "Advanced", "bio": "Tárrega fan", "instrument": "Guitar"}},
        ).json()
        assert p["name"] == "Carol" and p["profile"] == {
            "instrument": "Guitar",
            "level": "Advanced",
            "bio": "Tárrega fan",
        }
        assert c.patch("/api/me", json={"profile": {"level": "Wizard"}}).json()["profile"]["level"] == ""
        assert c.patch("/api/me", json={"email": "bad"}).status_code == 400
        assert c.post("/api/me/password", json={"current": "wrong", "new": "carol-pass2"}).status_code == 400
        old_token = c.cookies.get("rosette_session")
        assert c.post("/api/me/password", json={"current": "carol-pass1", "new": "carol-pass2"}).status_code == 200
        assert c.get("/api/me").status_code == 200  # still signed in here
        with TestClient(app) as other:  # ...but the old token no longer works
            assert other.get("/api/me", headers={"Authorization": f"Bearer {old_token}"}).status_code == 401
        assert c.post("/api/me/unlink-google").status_code == 200  # has a password, so allowed
    with signed_up(app, "dave", "dave-pass1", email="carol@example.com".replace("carol", "dave")):
        pass
    with TestClient(app) as c:
        assert (
            c.post(
                "/api/auth/register", json={"username": "erin", "email": "CAROL@example.com", "password": "erin-pass1"}
            ).status_code
            == 400
        )


def test_each_user_sees_only_their_own(client, app):
    pid = client.post("/api/pieces", files={"file": ("x.musicxml", b'<?xml version="1.0"?><score-partwise/>')}).json()[
        "id"
    ]
    bid = client.post("/api/books", files={"file": ("b.pdf", PDF)}).json()["id"]
    with signed_up(app) as bob:
        assert bob.get("/api/pieces").json() == [] and bob.get("/api/books").json() == []
        assert bob.get(f"/api/pieces/{pid}").status_code == 404
        assert bob.get(f"/api/books/{bid}/file").status_code == 404
        assert bob.get("/api/admin/users").status_code == 403


def test_admin_looks_after_accounts(client, app):
    with signed_up(app) as bob:
        uid = bob.get("/api/me").json()["id"]
        users = client.get("/api/admin/users").json()
        assert [u["username"] for u in users["users"]] == ["admin", "bob"] and "rate_pieces" in users["features"]
        # turned off: signed out at once, can't sign in
        assert client.patch(f"/api/admin/users/{uid}", json={"disabled": True}).json()["disabled"]
        assert bob.get("/api/me").status_code == 401
        r = bob.post("/api/auth/login", json={"username": "bob", "password": "bob-password"})
        assert "turned off" in r.json()["detail"]
        client.patch(f"/api/admin/users/{uid}", json={"disabled": False})
        # a one-time password
        temp = client.post(f"/api/admin/users/{uid}/reset-password").json()["password"]
        assert bob.post("/api/auth/login", json={"username": "bob", "password": temp}).status_code == 200
        # roles: the last admin stays
        me = client.get("/api/me").json()["id"]
        assert "own admin" in client.patch(f"/api/admin/users/{me}", json={"role": "user"}).json()["detail"]
        assert client.patch(f"/api/admin/users/{uid}", json={"role": "admin"}).json()["role"] == "admin"
        assert "rate_pieces" in bob.get("/api/me").json()["features"]
        client.patch(f"/api/admin/users/{uid}", json={"role": "user"})
        # removed: the name is free again
        assert client.delete(f"/api/admin/users/{me}").status_code == 400
        assert client.delete(f"/api/admin/users/{uid}").status_code == 204
        assert bob.get("/api/me").status_code == 401
    with signed_up(app, "bob", "another-pass"):
        pass
    assert [u["username"] for u in client.get("/api/admin/users").json()["users"]] == ["admin", "bob"]


def test_shared_books(client, app):
    bid = client.post(
        "/api/books", files={"file": ("Sor.pdf", PDF)}, data={"title": "Sor 12 Studies", "short": "Sor"}
    ).json()["id"]
    client.patch(f"/api/books/{bid}", json={"exercises": [{"title": "Study 1", "page": 3}]})
    assert client.post(f"/api/books/{bid}/share", json={}).status_code == 400  # rights not confirmed
    sb = client.post(f"/api/books/{bid}/share", json={"confirm": True}).json()
    assert sb["title"] == "Sor 12 Studies" and sb["sharedBy"] == "local"
    assert client.get("/api/books").json()[0]["sharedAs"] == sb["id"]
    with signed_up(app) as bob:
        assert bob.post(f"/api/books/{bid}/share", json={"confirm": True}).status_code == 403
        (seen,) = bob.get("/api/shared-books").json()
        assert seen["id"] == sb["id"] and seen["sharedBy"] is None  # who shared it: admins only
        assert bob.get(f"/api/shared-books/{sb['id']}/file").content == PDF
        r = bob.post(f"/api/shared-books/{sb['id']}/import")
        mine = r.json()
        assert r.status_code == 201 and mine["exercises"][0]["title"] == "Study 1" and mine["sharedFrom"] == sb["id"]
        assert bob.post(f"/api/shared-books/{sb['id']}/import").status_code == 200  # already there
        assert bob.delete(f"/api/shared-books/{sb['id']}").status_code == 403
        # withdrawn: Bob keeps his copy
        assert client.delete(f"/api/shared-books/{sb['id']}").status_code == 204
        assert bob.get("/api/shared-books").json() == []
        assert bob.get(f"/api/books/{mine['id']}/file").content == PDF


def test_shared_built_in_book_keeps_its_id(client, app):
    with client.app.state.db.sessions() as db:
        from rosette.models import Book

        client.app.state.blobs.put("users/local/books/segovia.pdf", PDF, "application/pdf")
        db.add(Book(user_id="local", id="segovia", title="Segovia scales", short="Segovia",
                    file_key="users/local/books/segovia.pdf",
                    size=len(PDF), template="segovia", exercises=[]))  # fmt: skip
        db.commit()
    sid = client.post("/api/books/segovia/share", json={"confirm": True}).json()["id"]
    with signed_up(app) as bob:
        assert bob.post(f"/api/shared-books/{sid}/import").json()["id"] == "segovia"


def test_other_sites_cannot_make_changes(client):
    r = client.post("/api/books", files={"file": ("b.pdf", PDF)}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    assert client.get("/api/books", headers={"Origin": "https://evil.example"}).status_code == 200  # reading is fine
    assert (
        client.post("/api/books", files={"file": ("b.pdf", PDF)}, headers={"Origin": "http://testserver"}).status_code
        == 201
    )


class FakeGoogle:
    def __init__(self, ident):
        self.ident = ident

    def __call__(self, cfg, redirect_uri, code):
        assert code == "the-code" and redirect_uri.endswith("/api/auth/google/callback")
        return self.ident


def google(c, ident, monkeypatch, mode="login", next="/practice"):
    monkeypatch.setattr(accounts, "google_identity", FakeGoogle(ident))
    r = c.get(f"/api/auth/google/start?mode={mode}&next={next}", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"].startswith("https://accounts.google.com/")
    state = r.headers["location"].split("state=")[1].split("&")[0]
    return c.get(f"/api/auth/google/callback?state={state}&code=the-code", follow_redirects=False)


@pytest.fixture
def google_settings(settings):
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    (settings.data_dir / "google-oauth.json").write_text(
        json.dumps({"web": {"client_id": "cid", "client_secret": "s"}})
    )
    return settings


def test_google_sign_in(google_settings, monkeypatch):
    app = create_app(google_settings)
    with TestClient(app) as c:
        assert c.get("/api/auth/options").json()["google"] is True
        r = google(c, {"sub": "g-1", "email": "gina@example.com", "name": "Gina"}, monkeypatch, next="//evil.example")
        assert r.headers["location"] == "/"  # only paths on this site
        me = c.get("/api/me").json()
        assert (me["username"], me["email"], me["google"], me["hasPassword"]) == (
            "gina",
            "gina@example.com",
            True,
            False,
        )
        assert c.post("/api/me/unlink-google").status_code == 400  # no password yet: would be locked out
        # the same Google account again: the same Rosette account
        c.post("/api/auth/logout")
        google(c, {"sub": "g-1", "email": "gina@example.com", "name": "Gina"}, monkeypatch)
        assert c.get("/api/me").json()["id"] == me["id"]
        assert (
            c.post("/api/auth/login", json={"username": "gina", "password": "anything!"}).json()["detail"]
            == "This account signs in with Google."
        )


def test_google_never_takes_over_a_password_account(google_settings, monkeypatch):
    app = create_app(google_settings)
    with signed_up(app, "hal", "hal-password", email="hal@example.com") as hal:
        with TestClient(app) as stranger:
            r = google(stranger, {"sub": "g-2", "email": "hal@example.com", "name": "Hal"}, monkeypatch)
            assert r.headers["location"].startswith("/login?error=") and "already+exists" in r.headers["location"]
            assert stranger.get("/api/me").status_code == 401
        # Hal links Google himself, from his profile
        r = google(hal, {"sub": "g-2", "email": "hal@example.com", "name": "Hal"}, monkeypatch, mode="link")
        assert r.headers["location"] == "/profile?linked=1" and hal.get("/api/me").json()["google"] is True
    with TestClient(app) as c:
        google(c, {"sub": "g-2", "email": "hal@example.com", "name": "Hal"}, monkeypatch)
        assert c.get("/api/me").json()["username"] == "hal"


def test_google_state_must_match(google_settings):
    with TestClient(create_app(google_settings)) as c:
        r = c.get("/api/auth/google/callback?state=forged&code=x", follow_redirects=False)
        assert "expired" in r.headers["location"]


def test_google_not_set_up(anon):
    r = anon.get("/api/auth/google/start", follow_redirects=False)
    assert r.headers["location"].startswith("/login?error=")
