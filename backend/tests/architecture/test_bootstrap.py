from contextlib import contextmanager
from http.cookies import SimpleCookie
from types import SimpleNamespace

import pytest
from dependency_injector import providers
from fastapi import Depends, Request
from fastapi.testclient import TestClient

from appachas.contexts.groups.group_creation.application.handler import CreatedGroup
from appachas.contexts.groups.shared.infrastructure.http.dependencies import connection
from appachas.contexts.groups.shared.infrastructure.http.security import (
    client_address,
    creation_bucket,
)
from appachas.infrastructure.bootstrap.adapters import Settings, checked_database_url
from appachas.infrastructure.bootstrap.container import Container
from appachas.main import create_app
from tests.mothers import FrozenClock, GroupMother

PRODUCTION_SETTINGS = Settings("unused", "cron", True, ("https://appachas.vercel.app",), 2)


def test_invalid_database_configuration_does_not_echo_credentials():
    with pytest.raises(ValueError) as error:
        checked_database_url("postgresql://db.example/postgres?private=confidential")
    assert "private" not in str(error.value)
    assert "confidential" not in str(error.value)


@pytest.mark.parametrize("mode", ["", "?sslmode=disable", "?sslmode=prefer", "?sslmode=allow"])
def test_remote_runtime_and_migrations_require_tls(mode):
    with pytest.raises(ValueError, match="require TLS"):
        checked_database_url("postgresql://db.example/postgres" + mode)
    with pytest.raises(ValueError, match="require TLS"):
        checked_database_url("postgresql://localhost/postgres?hostaddr=192.0.2.1")


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "postgres"])
def test_local_database_remains_usable_and_remote_accepts_strict_tls(host):
    assert checked_database_url(f"postgresql://{host}/appachas")
    for mode in ("require", "verify-ca", "verify-full"):
        url = f"postgresql://db.example/postgres?sslmode={mode}"
        assert checked_database_url(url) == url


class FakePool:
    def __init__(self):
        self.opened = self.closed = self.acquired = self.released = 0

    def open(self):
        self.opened += 1

    def close(self):
        self.closed += 1

    @contextmanager
    def connection(self):
        self.acquired += 1
        try:
            yield self
        finally:
            self.released += 1

    def execute(self, query, params=None):
        return self

    def fetchone(self):
        return (1,)


@pytest.fixture
def fake_application(request):
    container = Container()
    pool = FakePool()
    container.pool.override(providers.Object(pool))
    settings = getattr(request, "param", Settings("unused", "cron", False, (), 2, app_env="test"))
    container.settings.override(providers.Object(settings))
    app = create_app(container)
    yield app, pool
    container.unwire()
    container.reset_override()


def test_request_resource_returns_connection_and_lifespan_closes_pool(fake_application):
    # Arrange / Given
    app, pool = fake_application
    # Act / When
    with TestClient(app) as client:
        response = client.get("/api/internal/ready", headers={"Authorization": "Bearer cron"})
    # Assert / Then
    assert response.status_code == 200
    assert (pool.opened, pool.closed, pool.acquired, pool.released) == (1, 1, 1, 1)


@pytest.mark.parametrize("fake_application", [PRODUCTION_SETTINGS], indirect=True)
def test_readiness_rejects_an_unexpected_production_role_without_details(fake_application, caplog):
    app, pool = fake_application
    pool.fetchone = lambda: None
    with TestClient(app) as client:
        response = client.get("/api/internal/ready", headers={"Authorization": "Bearer cron"})
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"
    assert "appachas_runtime" not in response.text
    assert "database_unavailable" in caplog.text
    assert pool.acquired == pool.released == 1


def test_health_is_rate_limited_and_never_uses_the_pool(fake_application, caplog):
    app, pool = fake_application
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {"status": "ok"}
        assert client.get("/api/health").status_code == 200
        response = client.get("/api/health")
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"
    assert response.headers["Retry-After"] == "60"
    assert response.headers["Cache-Control"] == "no-store"
    assert pool.acquired == 0
    assert "rate_limited endpoint=health" in caplog.text


@pytest.mark.parametrize("route", ["ready", "expire"])
def test_rejected_internal_checks_do_not_acquire_a_connection(fake_application, route):
    app, pool = fake_application
    with TestClient(app) as client:
        for headers in ({}, {"Authorization": "Bearer invalid"}):
            assert client.get(f"/api/internal/{route}", headers=headers).status_code == 403
    assert pool.acquired == 0


def test_quota_only_uses_platform_address_on_vercel(monkeypatch):
    def address(header: bytes):
        return client_address(
            Request(
                {
                    "type": "http",
                    "client": ("::ffff:192.0.2.1", 443),
                    "headers": [
                        (b"x-vercel-forwarded-for", header),
                        (b"x-forwarded-for", b"192.0.2.2"),
                    ],
                }
            )
        )

    monkeypatch.delenv("VERCEL", raising=False)
    assert address(b"2001:db8::123") == "192.0.2.1"
    monkeypatch.setenv("VERCEL", "1")
    first = creation_bucket(address(b"2001:db8::123"), "secret")
    assert creation_bucket(address(b"2001:db8::456"), "secret") == first
    assert creation_bucket(address(b"2001:db8::456"), "another") != first
    assert creation_bucket(address(b"2001:db8:0:1::1"), "secret") != first
    assert creation_bucket("192.0.2.1", "") == 0


def test_shared_quota_rejection_does_not_create_group_or_cookie(fake_application, caplog):
    app, pool = fake_application
    pool.fetchone = lambda: None
    body = {
        "name": "Viaje",
        "start_date": "2026-02-01",
        "end_date": "2026-02-02",
        "timezone": "Europe/Madrid",
        "members": ["A", "B"],
        "creator_index": 0,
    }
    with TestClient(app) as client:
        response = client.post("/api/groups", json=body, headers={"Origin": "http://testserver"})
    assert response.status_code == 429
    assert "set-cookie" not in response.headers
    assert response.json()["code"] == "rate_limited"
    assert response.headers["Retry-After"] == "60"
    assert pool.acquired == pool.released == 1
    assert "rate_limited endpoint=create" in caplog.text
    assert "Viaje" not in caplog.text


def test_failure_returns_request_resource_and_never_logs_private_exception(
    fake_application, caplog
):
    # Arrange / Given
    app, pool = fake_application

    @app.get("/api/failure")
    def failure(current=Depends(connection)):
        raise RuntimeError("private-alias private-token secret-SQL")

    # Act / When
    with TestClient(app) as client:
        response = client.get("/api/failure")
    # Assert / Then
    assert response.status_code == 500
    assert pool.released == pool.acquired == 1
    assert "private" not in response.text
    assert "private" not in caplog.text
    assert "secret-SQL" not in caplog.text


def test_cross_origin_mutation_rejected_before_acquiring_connection(fake_application):
    # Arrange / Given
    app, pool = fake_application
    # Act / When
    with TestClient(app) as client:
        response = client.post("/api/groups", json={}, headers={"Origin": "https://evil.example"})
    # Assert / Then
    assert response.status_code == 403
    assert response.json()["code"] == "origin_forbidden"
    assert pool.acquired == 0


def test_creation_rate_limit_returns_problem_details(fake_application, monkeypatch):
    # Arrange / Given
    app, _ = fake_application
    with TestClient(app) as client:
        for _ in range(2):
            client.post("/api/groups", json={}, headers={"Origin": "http://testserver"})
        # A request already over quota should not buffer the body.
        monkeypatch.setattr(Request, "body", lambda _: pytest.fail("read a rejected body"))
        # Act / When
        response = client.post("/api/groups", json={}, headers={"Origin": "http://testserver"})
    # Assert / Then
    assert response.status_code == 429
    assert response.json()["code"] == "rate_limited"


@pytest.mark.parametrize("fake_application", [PRODUCTION_SETTINGS], indirect=True)
@pytest.mark.parametrize(
    "base_url,headers,status",
    [
        ("https://appachas.es", {"Origin": "https://appachas.es"}, 200),
        ("https://appachas.vercel.app", {"Origin": "https://appachas.vercel.app"}, 200),
        (
            "https://internal.vercel",
            {"Origin": "https://appachas.es", "X-Forwarded-Host": "appachas.es"},
            403,
        ),
        ("https://appachas.es", {"Referer": "https://appachas.es/g"}, 200),
        ("https://appachas.es", {"Origin": "https://unrelated.example"}, 403),
    ],
)
def test_custom_domain_origin_validation_preserves_legacy_access(
    fake_application, base_url, headers, status
):
    # Arrange / Given: the explicit origin setting still names only the legacy domain.
    app, pool = fake_application

    @app.post("/api/domain-probe")
    def probe():
        return {"ok": True}

    # Act / When
    with TestClient(app, base_url=base_url) as client:
        response = client.post("/api/domain-probe", headers=headers)

    # Assert / Then
    assert response.status_code == status
    assert pool.acquired == 0
    if status == 403:
        assert response.json()["code"] == "origin_forbidden"


@pytest.mark.parametrize("fake_application", [PRODUCTION_SETTINGS], indirect=True)
@pytest.mark.parametrize(
    "host",
    [
        "https://www.appachas.es",
        "https://appachas.vercel.app",
        "https://preview.example",
        "https://appachas.es.example",
        "http://localhost:4173",
        "http://appachas.es",
    ],
)
def test_only_canonical_production_host_can_create_groups(fake_application, host):
    app, pool = fake_application
    with TestClient(app, base_url=host) as client:
        for origin in (host, "https://appachas.es"):
            headers = {"Origin": origin, "X-Forwarded-Host": "appachas.es"}
            response = client.post("/api/groups", json={}, headers=headers)
            assert response.status_code == 403
    assert pool.acquired == 0


@pytest.mark.parametrize("fake_application", [PRODUCTION_SETTINGS], indirect=True)
def test_cross_site_group_reads_are_rejected_even_if_browser_sends_a_cookie(fake_application):
    app, pool = fake_application
    with TestClient(app, base_url="https://appachas.es") as client:
        response = client.get(
            "/api/group",
            headers={
                "Sec-Fetch-Site": "cross-site",
                "Cookie": "appachas_example=example",
                "X-Appachas-Group": "00000000-0000-4000-8000-000000000001",
            },
        )
    assert response.status_code == 403
    assert response.json()["code"] == "origin_forbidden"
    assert pool.acquired == 0


@pytest.mark.parametrize("fake_application", [PRODUCTION_SETTINGS], indirect=True)
def test_group_creation_uses_canonical_origin_and_host_only_secure_session_cookie(
    fake_application,
):
    # Arrange / Given
    origin = "https://appachas.es"
    app, pool = fake_application
    clock = FrozenClock()
    group = GroupMother.with_members()
    created = CreatedGroup(
        group, "creator-entry-example", "member-entry-example", "session-example"
    )
    app.state.container.create_group.override(
        providers.Factory(
            lambda uow_factory: SimpleNamespace(handle=lambda command: created, clock=clock)
        )
    )
    body = {
        "name": group.name,
        "start_date": group.start_date.isoformat(),
        "end_date": group.end_date.isoformat(),
        "timezone": group.timezone,
        "members": [member.alias for member in group.members],
        "creator_index": 0,
    }

    # Act / When
    with TestClient(app, base_url=origin) as client:
        response = client.post("/api/groups", headers={"Origin": origin}, json=body)

    # Assert / Then
    assert response.status_code == 201
    result = response.json()
    assert result["creator_url"] == f"{origin}/grupo/privado#{created.creator_token}"
    assert result["member_url"] == f"{origin}/grupo/entrar#{created.member_token}"
    cookies = SimpleCookie(response.headers["set-cookie"])
    assert len(cookies) == 1
    cookie = cookies[f"appachas_{group.id}"]
    assert cookie["domain"] == ""
    assert cookie["path"] == "/api"
    assert cookie["secure"]
    assert cookie["httponly"]
    assert int(cookie["max-age"]) == 366 * 86400
    assert cookie["samesite"] == "strict"
    assert pool.acquired == pool.released == 1
