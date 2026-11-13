def test_health_reports_each_part(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["database"] is True
    assert body["storage"] is True
    assert isinstance(body["audiveris"], bool)


def test_serves_the_built_app_but_not_for_unknown_api_paths(settings, tmp_path):
    from fastapi.testclient import TestClient

    from rosette.main import create_app

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>Rosette</title>")
    (dist / "rosette.svg").write_text("<svg/>")
    settings.web_dist = dist
    with TestClient(create_app(settings)) as c:
        assert "Rosette" in c.get("/").text
        assert "Rosette" in c.get("/pieces/abc").text  # client-side route
        assert c.get("/rosette.svg").text == "<svg/>"
        r = c.get("/api/nothing-here")
        assert r.status_code == 404 and r.headers["content-type"].startswith("application/json")
