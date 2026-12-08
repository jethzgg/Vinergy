"""Tests for the `/_AMapService` OpNavi security proxy router."""

from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app


def test_opnavi_proxy_returns_503_when_jscode_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPNAVI_SECURITY_JS_CODE", raising=False)
    client = TestClient(app)

    response = client.get("/_AMapService/v3/config/district?keywords=Hanoi")

    assert response.status_code == 503
    assert response.text == "OpNavi proxy not configured"


def test_opnavi_proxy_injects_jscode_strips_sensitive_headers_and_selects_region(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: list[dict] = []

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def request(self, method: str, url: str, params=None, headers=None, content=None):
            captured.append(
                {
                    "method": method,
                    "url": url,
                    "params": list(params or []),
                    "headers": {k.lower(): v for k, v in (headers or {}).items()},
                    "content": content,
                }
            )
            return httpx.Response(
                status_code=200,
                content=b'{"status":"1"}',
                headers={"content-type": "application/json; charset=utf-8"},
            )

    monkeypatch.setattr("app.opnavi_proxy.httpx.AsyncClient", FakeAsyncClient)
    monkeypatch.setenv("OPNAVI_SECURITY_JS_CODE", "secret_js_code")

    client = TestClient(app)

    # Default region -> sg
    monkeypatch.delenv("VITE_OPNAVI_REGION", raising=False)
    res_sg = client.get(
        "/_AMapService/v3/geocode/geo?address=Hanoi",
        headers={"Cookie": "vinergy_sid=secret_cookie", "Authorization": "Bearer abc"},
    )
    assert res_sg.status_code == 200
    assert res_sg.json() == {"status": "1"}
    assert captured[0]["url"] == "https://sg-restapi.opnavi.com/v3/geocode/geo"
    assert ("jscode", "secret_js_code") in captured[0]["params"]
    assert ("address", "Hanoi") in captured[0]["params"]
    assert "cookie" not in captured[0]["headers"]
    assert "authorization" not in captured[0]["headers"]

    # VITE_OPNAVI_REGION=de -> de
    monkeypatch.setenv("VITE_OPNAVI_REGION", "de")
    res_de = client.post("/_AMapService/v3/assistant/coordinate/convert", content=b"payload")
    assert res_de.status_code == 200
    assert captured[1]["method"] == "POST"
    assert captured[1]["url"] == "https://de-restapi.opnavi.com/v3/assistant/coordinate/convert"
    assert ("jscode", "secret_js_code") in captured[1]["params"]
    assert captured[1]["content"] == b"payload"
