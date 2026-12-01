"""Fetch only public http(s) addresses, checking the first URL and every redirect target.

For routes that fetch a caller-supplied URL. Limit: the name is resolved here and again when connecting, so a
DNS answer that changes between the two is not blocked (that needs connection pinning or an egress proxy).
"""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class BlockedUrlError(ValueError):
    pass


def assert_public_http_url(url: str) -> None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise BlockedUrlError("URL_NOT_HTTP")
    if parts.username or parts.password:
        raise BlockedUrlError("URL_CREDENTIALS_NOT_ALLOWED")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
        resolved = socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)
    except (OSError, ValueError) as exc:
        raise BlockedUrlError("URL_UNRESOLVABLE") from exc
    for entry in resolved:
        address = ipaddress.ip_address(entry[4][0].split("%", 1)[0])
        mapped = getattr(address, "ipv4_mapped", None)
        address = mapped or address
        # is_global is false for loopback, private, link-local, shared and reserved ranges.
        if not address.is_global or address.is_multicast:
            raise BlockedUrlError("URL_NOT_PUBLIC")


class _PublicRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D102 - urllib signature
        assert_public_http_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def open_public_url(request: Request, *, timeout: float):
    assert_public_http_url(request.full_url)
    return build_opener(_PublicRedirects).open(request, timeout=timeout)
