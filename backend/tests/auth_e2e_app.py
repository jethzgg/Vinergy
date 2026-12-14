"""FastAPI entrypoint for the browser test's local Google fixture."""

import os
from urllib.parse import parse_qs, urlencode, urlsplit

from fastapi import Request
from fastapi.responses import RedirectResponse, Response
import psycopg

from app.auth.google_oauth import GoogleProfile

database_url = os.environ.get("DATABASE_URL", "")
if database_url:
    database_info = psycopg.conninfo.conninfo_to_dict(database_url)
    if database_url != os.environ.get("TEST_DATABASE_URL") or not database_info.get("dbname", "").endswith("_test"):
        raise RuntimeError("The OAuth browser fixture requires an isolated test database")

from app.main import app  # noqa: E402


if database_url:
    service = app.state.driver_auth_service
    start_google_login = service.start_google_login

    def start_test_login() -> tuple[str, str]:
        url, cookie = start_google_login()
        callback = urlsplit(service.google_redirect_uri)
        return f"{callback.scheme}://{callback.netloc}/__test/google/consent?{urlsplit(url).query}", cookie

    def test_consent(request: Request) -> Response:
        """Return a code from the local provider instead of contacting Google."""
        params = parse_qs(request.url.query)
        if (
            params.get("redirect_uri") != [service.google_redirect_uri]
            or params.get("code_challenge_method") != ["S256"]
            or not all(params.get(name) for name in ("state", "nonce", "code_challenge"))
        ):
            return Response(status_code=400)
        query = urlencode({"code": "browser-test-code", "state": params["state"][0]})
        return RedirectResponse(f"{service.google_redirect_uri}?{query}", status_code=302)

    def exchange_test_code(*, code: str, **_: object) -> str:
        if code != "browser-test-code":
            raise ValueError("Unexpected OAuth fixture code")
        return "browser-test-id-token"

    def verify_test_token(token: str, *, expected_nonce: str, **_: object) -> GoogleProfile:
        if token != "browser-test-id-token" or not expected_nonce:
            raise ValueError("Unexpected OIDC fixture input")
        return GoogleProfile(
            sub="browser-fixture-driver",
            email="driver@example.test",
            email_verified=True,
            display_name="Browser fixture driver",
        )

    service.start_google_login = start_test_login
    service._exchange_code = exchange_test_code
    service._verify_id_token = verify_test_token
    app.add_api_route("/__test/google/consent", test_consent, include_in_schema=False)
