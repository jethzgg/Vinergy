"""Regression checks for the retired OpNavi proxy."""

import pytest


@pytest.mark.parametrize("method", ["GET", "POST"])
def test_retired_proxy_is_not_routed(client, monkeypatch, method):
    monkeypatch.setenv("OPNAVI_SECURITY_JS_CODE", "test-only")
    response = client.request(method, "/_AMapService/v3/config/district")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "ROUTE_NOT_FOUND"
