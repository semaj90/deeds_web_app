import socket
import sys
from pathlib import Path
from urllib.request import Request

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import atlas_public_url_guard_v1 as guard  # noqa: E402


def resolves_to(monkeypatch, *addresses):
    monkeypatch.setattr(
        guard.socket, "getaddrinfo",
        lambda host, port, **_: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (a, port)) for a in addresses],
    )


@pytest.mark.parametrize("address", [
    "127.0.0.1", "10.0.0.5", "172.17.0.1", "192.168.65.254", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1",
])
def test_internal_addresses_are_blocked(monkeypatch, address):
    resolves_to(monkeypatch, address)
    with pytest.raises(guard.BlockedUrlError, match="URL_NOT_PUBLIC"):
        guard.assert_public_http_url("http://any.example/page")


def test_one_internal_answer_blocks_the_whole_name(monkeypatch):
    resolves_to(monkeypatch, "93.184.216.34", "10.0.0.1")
    with pytest.raises(guard.BlockedUrlError):
        guard.assert_public_http_url("https://mixed.example/")


def test_public_address_is_allowed(monkeypatch):
    resolves_to(monkeypatch, "93.184.216.34")
    guard.assert_public_http_url("https://public.example/page")


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://public.example/x", "http://user:pw@public.example/", "http:///nohost"])
def test_other_schemes_and_credentials_are_blocked(url):
    with pytest.raises(guard.BlockedUrlError):
        guard.assert_public_http_url(url)


def test_redirect_to_internal_address_is_blocked(monkeypatch):
    resolves_to(monkeypatch, "127.0.0.1")
    with pytest.raises(guard.BlockedUrlError):
        guard._PublicRedirects().redirect_request(Request("https://public.example/"), None, 302, "Found", {}, "http://localhost:8095/health")


def test_open_checks_before_connecting(monkeypatch):
    resolves_to(monkeypatch, "10.1.2.3")
    monkeypatch.setattr(guard, "build_opener", lambda *_: pytest.fail("must not connect"))
    with pytest.raises(guard.BlockedUrlError):
        guard.open_public_url(Request("http://internal.example/"), timeout=1)
