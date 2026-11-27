"""Options are on unless an admin turns one off for everyone, or a person for themselves."""

from conftest import signed_up


def test_options_are_on_by_default(client):
    o = client.get("/api/options").json()["home_messages"]
    assert o["on"] and o["site"] and o["mine"] and o["name"]


def test_a_person_turns_an_option_off_for_themselves_only(client, app):
    with signed_up(app) as bob:
        r = bob.put("/api/options", json={"home_messages": False})
        o = r.json()["home_messages"]
        assert r.status_code == 200 and (o["site"], o["mine"], o["on"]) == (True, False, False)
        assert bob.get("/api/options").json()["home_messages"]["on"] is False
        assert client.get("/api/options").json()["home_messages"]["on"] is True  # others keep it
        assert bob.put("/api/options", json={"home_messages": True}).json()["home_messages"]["on"] is True


def test_an_admin_turns_an_option_off_for_everyone(client, app):
    with signed_up(app) as bob:
        assert bob.put("/api/admin/options", json={"home_messages": False}).status_code == 403
        r = client.put("/api/admin/options", json={"home_messages": False})
        assert r.status_code == 200 and r.json()["home_messages"]["site"] is False
        b = bob.get("/api/options").json()["home_messages"]
        assert b["site"] is False and b["mine"] is True and b["on"] is False  # their own choice is kept for later
        client.put("/api/admin/options", json={"home_messages": True})
        assert bob.get("/api/options").json()["home_messages"]["on"] is True


def test_unknown_options_and_values_are_refused(client):
    assert client.put("/api/options", json={"nope": False}).status_code == 400
    assert client.put("/api/options", json={"home_messages": "off"}).status_code == 422
    assert client.put("/api/admin/options", json={"nope": True}).status_code == 400


def test_options_need_signing_in(anon):
    assert anon.get("/api/options").status_code == 401
