"""Server-side proxy for OpNavi JS API security verification (`/_AMapService/*`)."""

from __future__ import annotations

import os

import httpx
from fastapi import APIRouter, Request, Response

router = APIRouter(tags=["opnavi"])

_SKIP_REQUEST_HEADERS = frozenset({"cookie", "authorization", "host", "content-length", "connection"})


@router.api_route("/_AMapService/{subpath:path}", methods=["GET", "POST"])
async def proxy_opnavi(subpath: str, request: Request) -> Response:
    """Forward OpNavi service requests with server-side `jscode`, stripping session cookies."""
    security_code = os.getenv("OPNAVI_SECURITY_JS_CODE", "").strip()
    if not security_code:
        return Response(status_code=503, content="OpNavi proxy not configured")

    region = "de" if os.getenv("VITE_OPNAVI_REGION", "").strip() == "de" else "sg"
    upstream_url = f"https://{region}-restapi.opnavi.com/{subpath}"

    params = [(k, v) for k, v in request.query_params.multi_items() if k.lower() != "jscode"]
    params.append(("jscode", security_code))

    forward_headers = {
        k: v for k, v in request.headers.items() if k.lower() not in _SKIP_REQUEST_HEADERS
    }
    body = await request.body() if request.method == "POST" else None

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            upstream = await client.request(
                method=request.method,
                url=upstream_url,
                params=params,
                headers=forward_headers,
                content=body,
            )
    except httpx.HTTPError:
        return Response(status_code=502, content="OpNavi upstream request failed")

    headers = {}
    content_type = upstream.headers.get("content-type")
    if content_type:
        headers["Content-Type"] = content_type
    return Response(status_code=upstream.status_code, content=upstream.content, headers=headers)
