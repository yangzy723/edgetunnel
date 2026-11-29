"""Exercise the production Pages bundle with an isolated real D1 database."""
import contextlib
import http.cookiejar
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
PASSWORD = "isolated-test-password"


class Client:
    def __init__(self, base):
        self.base = base
        self.cookies = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(self.cookies))

    def call(self, path, data=None, status=200, headers=None):
        request = urllib.request.Request(self.base + "/api/" + path,
            data=None if data is None else json.dumps(data).encode(),
            headers={"Content-Type": "application/json", **(headers or {})})
        try:
            response = self.opener.open(request, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        raw = response.read().decode("utf-8-sig")
        result = json.loads(raw) if "application/json" in response.headers.get("Content-Type", "") else raw
        assert response.code in (status if isinstance(status,tuple) else (status,)), (path, response.code, result)
        return result


@contextlib.contextmanager
def server():
    node = shutil.which("node")
    if not node:
        raise RuntimeError("Node.js 22+ is required on PATH")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix="opening-bell-test-") as tmp:
        directory = Path(tmp)
        subprocess.run([sys.executable,str(ROOT.parent / "eat/build.py"),"--out",str(directory / "site")],check=True,capture_output=True)
        (directory / ".dev.vars").write_text("STOCK_ADMIN_PASSWORD=" + PASSWORD)
        env = {**os.environ, "WRANGLER_SEND_METRICS": "false",
               "WRANGLER_LOG_PATH": str(directory / "wrangler.log")}
        log = open(directory / "server.log", "w+")
        process = subprocess.Popen([node, str(ROOT / "node_modules/wrangler/bin/wrangler.js"),
            "pages", "dev", str(directory / "site"), "--d1", "STOCK_DB", "--compatibility-date", "2026-08-26",
            "--ip", "127.0.0.1", "--port", str(port), "--inspector-port", "0"],
            cwd=directory, env=env, stdout=log, stderr=log, start_new_session=True)
        base = "http://127.0.0.1:" + str(port) + "/stock"
        try:
            for _ in range(200):
                if process.poll() is not None:
                    log.seek(0)
                    raise RuntimeError(log.read())
                try:
                    Client(base).call("state")
                    break
                except (OSError, AssertionError):
                    time.sleep(.15)
            else:
                log.seek(0)
                raise RuntimeError("Server did not start:\n" + log.read())
            yield base
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait()
            log.close()
