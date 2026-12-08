from fastapi.testclient import TestClient

from app import config
from app.main import app


def test_root_and_health_endpoints():
    client = TestClient(app, base_url="https://testserver")

    r_root = client.get("/")
    assert r_root.status_code == 200
    body = r_root.json()
    assert body["name"] == "TrustChain AI"
    assert body["status"] == "running"
    assert body["health_endpoint"] == "/health"
    assert body["docs_url"] == "/docs"

    r_health = client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json()["status"] == "ok"


def test_cors_allows_vercel_and_local_dev_without_wildcard():
    client = TestClient(app, base_url="https://testserver")
    allowed_origins = (
        "https://trust-chain-ai-gamma.vercel.app",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    )
    assert "*" not in config.CORS_ORIGINS
    for origin in allowed_origins:
        assert origin in config.CORS_ORIGINS
        preflight = client.options(
            "/v1/auth/login",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Authorization, Content-Type, X-CSRF-Token",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == origin
        assert preflight.headers.get("access-control-allow-credentials") == "true"

    disallowed = client.options(
        "/v1/auth/login",
        headers={
            "Origin": "https://untrusted.example.com",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert "access-control-allow-origin" not in disallowed.headers


def test_cross_site_cookie_attributes_csrf_and_bearer_auth(monkeypatch):
    monkeypatch.setattr(config, "COOKIE_SECURE", True)
    monkeypatch.setattr(config, "COOKIE_SAMESITE", "none")

    client = TestClient(app, base_url="https://testserver")
    reg = client.post(
        "/v1/auth/register",
        json={"username": "deployadmin", "password": "StrongPassword123", "display_name": "Deploy Admin"},
        headers={"Origin": "https://trust-chain-ai-gamma.vercel.app"},
    )
    assert reg.status_code == 200, reg.text
    assert reg.headers.get("access-control-allow-origin") == "https://trust-chain-ai-gamma.vercel.app"
    data = reg.json()
    token = data["token"]
    csrf = data["csrf_token"]

    set_cookies = reg.headers.get_list("set-cookie")
    session_hdr = next(h for h in set_cookies if h.startswith("tc_session="))
    assert "Secure" in session_hdr
    assert "HttpOnly" in session_hdr
    assert "samesite=none" in session_hdr.lower()

    # Cookie-only mutating request WITHOUT CSRF header must be blocked (403)
    bad_mut = client.post(
        "/v1/decide",
        json={"applicant_name": "Test", "requested_amount": 100000, "tenure_months": 12},
    )
    assert bad_mut.status_code == 403

    # Cookie + CSRF header succeeds
    ok_cookie = client.post(
        "/v1/decide",
        json={"applicant_name": "Cookie User", "requested_amount": 100000, "tenure_months": 12},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok_cookie.status_code == 200

    # Bearer token works cleanly even when browser blocks cross-site cookies
    cookie_free = TestClient(app)
    ok_bearer = cookie_free.post(
        "/v1/decide",
        json={"applicant_name": "Bearer User", "requested_amount": 100000, "tenure_months": 12},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert ok_bearer.status_code == 200

    # Logout clears cookies with matching SameSite/Secure attributes
    out = client.post("/v1/auth/logout")
    assert out.status_code == 200
    clear_hdrs = out.headers.get_list("set-cookie")
    assert any(h.startswith("tc_session=") and "samesite=none" in h.lower() and "secure" in h.lower() for h in clear_hdrs)
