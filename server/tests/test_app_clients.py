"""The phone apps: sign-in with a token instead of a cookie, CORS for their WebView, signed media links."""

import time

from fastapi.testclient import TestClient

from conftest import ADMIN_PASSWORD
from rosette import accounts
from test_recordings import save

APP = {"X-Rosette-Client": "app", "Origin": "https://localhost"}


def app_login(app, username="admin", password=ADMIN_PASSWORD):
    c = TestClient(app)
    c.__enter__()
    r = c.post("/api/auth/login", json={"username": username, "password": password}, headers=APP)
    assert r.status_code == 200, r.text
    return c, r


def test_app_sign_in_returns_a_token_and_no_cookie(app):
    c, r = app_login(app)
    body = r.json()
    assert body["token"] and body["mediaKey"] and body["role"] == "admin"
    assert "set-cookie" not in r.headers and not c.cookies
    assert c.get("/api/me").status_code == 401  # no cookie...
    me = c.get("/api/me", headers={**APP, "Authorization": "Bearer " + body["token"]})
    assert me.status_code == 200 and me.json()["mediaKey"]  # ...but the token works
    assert "token" not in me.json()
    c.__exit__(None, None, None)


def test_web_sign_in_is_unchanged(anon):
    r = anon.post("/api/auth/login", json={"username": "admin", "password": ADMIN_PASSWORD})
    assert "token" not in r.json() and "mediaKey" not in r.json() and "rosette_session" in r.headers["set-cookie"]
    assert "mediaKey" not in anon.get("/api/me").json()


def test_cors_lets_the_app_in_without_cookies(anon):
    pre = anon.options(
        "/api/auth/login",
        headers={"Origin": "capacitor://localhost", "Access-Control-Request-Method": "POST",
                 "Access-Control-Request-Headers": "content-type,x-rosette-client"},
    )  # fmt: skip
    assert pre.status_code == 200 and pre.headers["access-control-allow-origin"] == "capacitor://localhost"
    assert "access-control-allow-credentials" not in pre.headers
    other = anon.options(
        "/api/auth/login", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"}
    )
    assert "access-control-allow-origin" not in other.headers
    # changes from another site are still refused; from the app they're allowed
    assert anon.post("/api/auth/logout", headers={"Origin": "https://evil.example"}).status_code == 403
    assert anon.post("/api/auth/logout", headers={"Origin": "https://localhost"}).status_code == 204


def test_media_key_opens_files_only(app, client):
    rec = save(client).json()
    c, r = app_login(app)
    key = r.json()["mediaKey"]
    audio = f"/api/recordings/{rec['id']}/audio"
    assert c.get(audio).status_code == 401
    assert c.get(audio, params={"mk": key}).status_code == 200
    assert c.get("/api/recordings", params={"mk": key}).status_code == 401  # not data
    assert c.get("/api/me", params={"mk": key}).status_code == 401
    assert c.delete(f"/api/recordings/{rec['id']}", params={"mk": key}).status_code == 401  # not changes
    assert c.get(audio, params={"mk": key[:-2] + "xx"}).status_code == 401  # forged
    # it ends with the sign-in
    c.post("/api/auth/logout", headers={**APP, "Authorization": "Bearer " + r.json()["token"]})
    assert c.get(audio, params={"mk": key}).status_code == 401
    c.__exit__(None, None, None)


def test_media_key_expires(app):
    secret = b"s"
    key = accounts.media_key(secret, "tok", hours=0)
    h, exp, sig = key.split(".")
    assert int(exp) <= time.time() + 1
    old = f"{h}.{int(time.time()) - 10}"
    stale = f"{old}.{accounts._sign(secret, old)}"
    with app.state.db.sessions() as db:
        assert accounts.user_for_media_key(db, secret, stale) is None


def test_password_change_gives_the_app_a_new_token(app):
    c, r = app_login(app)
    h = {**APP, "Authorization": "Bearer " + r.json()["token"]}
    r2 = c.post("/api/me/password", json={"current": ADMIN_PASSWORD, "new": "a-new-password-1"}, headers=h)
    assert r2.status_code == 200 and r2.json()["token"] != r.json()["token"]
    assert c.get("/api/me", headers=h).status_code == 401
    assert c.get("/api/me", headers={**APP, "Authorization": "Bearer " + r2.json()["token"]}).status_code == 200
    c.__exit__(None, None, None)
