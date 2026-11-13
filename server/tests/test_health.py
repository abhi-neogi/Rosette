def test_health_reports_each_part(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert body["database"] is True
    assert body["storage"] is True
    assert isinstance(body["audiveris"], bool)
