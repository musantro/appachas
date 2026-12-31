"""Short-lived, loopback-only browser test for a new iOS simulator on a CI worker."""

import json
import mimetypes
import os
import re
import ssl
import subprocess
import threading
import time
from datetime import datetime, UTC, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from fastapi.testclient import TestClient
from appachas.main import app

PUBLIC = Path("public")
QA = Path(__file__).parent
ORIGIN = "https://appachas.es"
SITE = "https://localhost:7443"
EXTERNAL = "https://127.0.0.1:7443"
db = urlsplit(os.environ["DATABASE_URL"])
assert (db.hostname, db.port, db.path) == ("127.0.0.1", 54322, "/appachas")
assert os.environ["APP_ENV"] == "test" and os.environ["COOKIE_SECURE"] == "true"
done = threading.Event()
ready = threading.Event()
arrived = threading.Event()
lock = threading.Lock()
result = {}
api_events = []
phase = ""
failed = False


def request(method, path, headers, body=b""):
    with lock:
        api.cookies.clear()
        response = api.request(method, ORIGIN + path, headers=headers, content=body)
    return response


def bootstrap():
    today = datetime.now(UTC).date()
    r = request(
        "POST",
        "/api/groups",
        {"origin": ORIGIN, "content-type": "application/json"},
        json.dumps(
            {
                "name": "Ensayo local",
                "members": ["Ana", "Bruno", "Carla"],
                "creator_index": 0,
                "timezone": "UTC",
                "start_date": str(today),
                "end_date": str(today + timedelta(days=7)),
            }
        ),
    )
    assert r.status_code == 201
    obj = r.json()
    headers = {
        "origin": ORIGIN,
        "x-appachas-group": obj["group"]["id"],
        "content-type": "application/json",
    }
    actor = obj["group"]["members"][1]["id"]
    guest = request(
        "POST",
        "/api/group/claims",
        dict(headers, authorization="Bearer " + obj["member_token"]),
        json.dumps({"member_id": actor}),
    )
    assert guest.status_code == 200
    headers["cookie"] = r.headers["set-cookie"].split(";")[0]
    return obj, headers


def release():
    current = request("GET", "/api/group", creator)
    assert current.status_code == 200
    member = current.json()["members"][1]
    assert member["claimed"]
    r = request(
        "POST",
        f"/api/group/members/{member['id']}/release",
        creator,
        json.dumps({"version": member["version"]}),
    )
    assert r.is_success


# Negotiate per worker so an idle Safari preconnect cannot block the next connection.
class HTTPS(ThreadingHTTPServer):
    def process_request_thread(self, request, address):
        try:
            request.settimeout(45)
            stream = ssl_ctx.wrap_socket(request, server_side=True)
        except (ssl.SSLError, OSError):
            request.close()
            return
        super().process_request_thread(stream, address)


class Local(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, status, data=b"", mime="text/plain", cookie=None):
        if isinstance(data, str):
            data = data.encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(data)

    def serve(self):
        host = "https://" + self.headers["host"]
        assert host in (SITE, EXTERNAL)
        path = urlsplit(self.path).path
        assert "#" not in self.path and not any(
            k in self.path + self.headers.get("referer", "")
            for k in (obj["member_token"], obj["creator_token"])
        )
        n = int(self.headers.get("content-length", 0))
        assert 0 <= n <= 65536
        body = self.rfile.read(n)
        if path == "/qa/ready":
            assert host == EXTERNAL and self.command == "GET"
            self.send(200, "<html><title>Local test</title></html>", "text/html")
            ready.set()
            return
        if path.startswith("/qa/go/"):
            assert host == EXTERNAL and "cookie" not in self.headers
            with lock:
                if path != "/qa/go/" + phase or arrived.is_set():
                    return self.send(204)
                arrived.set()
            print("External navigation received", phase, flush=True)
            dest = "/grupo/entrar#" + obj["member_token"]
            if phase == "old":
                dest = "/g#" + obj["member_token"]
            if phase == "role":
                dest = "/grupo/privado#" + obj["member_token"]
            if phase == "creator":
                dest = "/grupo/privado#" + obj["creator_token"]
            if phase == "incomplete":
                dest = "/grupo/privado"
            page = f'<a href="{SITE}{dest}">Appachas</a><script>document.links[0].click()</script>'
            return self.send(200, page, "text/html; charset=utf-8")
        if host != SITE:
            return self.send(404)
        if path.startswith("/api/group"):
            h = {
                k: self.headers[k]
                for k in (
                    "content-type",
                    "authorization",
                    "cookie",
                    "x-appachas-group",
                    "sec-fetch-site",
                )
                if k in self.headers
            }
            if "origin" in self.headers:
                assert self.headers["origin"] == SITE
                h["origin"] = ORIGIN
            r = request(self.command, self.path, h, body)
            cookie = r.headers.get("set-cookie")
            if cookie:
                assert all(
                    k in cookie.lower()
                    for k in (
                        "secure",
                        "httponly",
                        "samesite=strict",
                        "path=/api",
                        "max-age=31622400",
                    )
                )
                assert "domain=" not in cookie.lower()
            if path in ("/api/group/session", "/api/group/claims"):
                active_cookie = any(
                    k.strip().partition("=")[0] == "appachas_" + obj["group"]["id"]
                    for k in h.get("cookie", "").split(";")
                )
                api_events.append((path.split("/")[-1], r.status_code, active_cookie))
            return self.send(
                r.status_code,
                r.content,
                r.headers.get("content-type", "application/json"),
                cookie,
            )
        assert "cookie" not in self.headers and "authorization" not in self.headers
        if path == "/qa/release":
            assert (
                self.command == "POST"
                and self.headers["origin"] == SITE
                and phase == "recover"
            )
            release()
            return self.send(200)
        if path == "/qa/finish/" + phase:
            assert self.command == "POST" and self.headers["origin"] == SITE
            data = json.loads(body)
            assert re.fullmatch("[a-z-]+", data["result"])
            result.update(data)
            self.send(200)
            done.set()
            return
        if path == "/qa/probe.js":
            return self.send(
                200, (QA / "probe.js").read_bytes(), "text/javascript; charset=utf-8"
            )
        if path == "/qa/axe.js":
            return self.send(
                200,
                Path("node_modules/axe-core/axe.min.js").read_bytes(),
                "text/javascript",
            )
        if path in ("/grupo/entrar", "/grupo/privado", "/g"):
            html = (PUBLIC / "index.html").read_text(encoding="utf-8")
            probe = f'<script src="/qa/axe.js"></script><script data-phase="{phase}" src="/qa/probe.js"></script>'
            return self.send(
                200,
                html.replace("</head>", probe + "</head>"),
                "text/html; charset=utf-8",
            )
        if re.fullmatch(
            r"/(?:assets/)?[a-zA-Z0-9._-]+\.(?:js|css|svg|woff2|png)", path
        ):
            asset = PUBLIC / path[1:]
            if asset.is_file():
                return self.send(
                    200,
                    asset.read_bytes(),
                    mimetypes.guess_type(path)[0] or "application/octet-stream",
                )
        return self.send(404)

    def do_GET(self):
        global failed
        try:
            self.serve()
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as e:
            failed = True
            print(
                "Local server failed",
                type(e).__name__,
                e.__traceback__.tb_next.tb_lineno,
                flush=True,
            )
            self.send(500)
            done.set()

    do_POST = do_GET


def sim(*args):
    return subprocess.check_output(
        ["xcrun", "simctl", *args], text=True, timeout=250
    ).strip()


def open_safari(url):
    try:
        sim("openurl", device, url)
    except subprocess.CalledProcessError as e:
        if e.returncode != 60:
            raise
        # The URL may still arrive while SpringBoard finishes launching Safari.
        print(
            "Simulator launch timed out; waiting for the local HTTPS response",
            flush=True,
        )


def warmup():
    ready.clear()
    for attempt in range(4):
        print("Waiting for Safari", attempt + 1, flush=True)
        if attempt in (0, 2):
            try:
                sim("launch", device, "com.apple.mobilesafari")
            except subprocess.CalledProcessError:
                print("Safari still starting", flush=True)
            time.sleep(6)
        open_safari(EXTERNAL + "/qa/ready")
        if ready.wait(timeout=45):
            print("Safari reached the local check page", flush=True)
            return
    raise TimeoutError("Safari did not open the local readiness page")


def open_step(name):
    global phase
    phase = name
    done.clear()
    result.clear()
    api_events.clear()
    print("Starting", name, flush=True)
    arrived.clear()
    for _ in range(3):
        open_safari(EXTERNAL + "/qa/go/" + name)
        if arrived.wait(timeout=28):
            break
    assert arrived.is_set(), "Safari did not request the external fixture"
    assert done.wait(timeout=95) and not failed and result
    safe = {
        k: result.get(k)
        for k in ("safari", "share", "secure", "width", "height", "version", "result")
    }
    print(name, safe, api_events, flush=True)
    assert (
        safe["safari"] and safe["secure"] and safe["share"] and safe["result"] == "pass"
    )
    if name in ("reopen", "old", "role", "reboot"):
        assert ("session", 200, True) in api_events
    if name == "incomplete":
        assert not api_events


def suite():
    warmup()
    open_step("recover")
    assert ("session", 403, False) in api_events and (
        "claims",
        200,
        False,
    ) in api_events
    time.sleep(5)
    sim("terminate", device, "com.apple.mobilesafari")
    warmup()
    open_step("reopen")
    open_step("old")
    open_step("role")
    open_step("incomplete")
    print("Rebooting test simulator", flush=True)
    sim("shutdown", device)
    sim("boot", device)
    sim("bootstatus", device)
    warmup()
    open_step("reboot")
    release()
    open_step("revoked")
    assert ("session", 403, True) in api_events
    open_step("creator")


if __name__ == "__main__":
    assert (
        os.environ.get("GITHUB_ACTIONS") == "true"
        and os.environ.get("GITHUB_EVENT_NAME") == "pull_request"
    )
    device = os.environ["QA_DEVICE"]
    assert re.fullmatch(r"[a-fA-F0-9-]{36}", device)
    with TestClient(app, raise_server_exceptions=False) as api:
        obj, creator = bootstrap()
        with HTTPS(("127.0.0.1", 7443), Local) as server:
            ssl_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ssl_ctx.load_cert_chain(".local/site.pem", ".local/site.key")
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                suite()
                assert not failed
            finally:
                server.shutdown()
