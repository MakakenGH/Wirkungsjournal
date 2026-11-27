from __future__ import annotations

import functools
import http.server
import socket
import threading
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class AppRequestHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".json": "application/json",
        ".js": "text/javascript",
        ".svg": "image/svg+xml",
    }

    def log_message(self, *args):  # keep test output readable
        pass


@pytest.fixture(scope="session")
def app_server():
    handler = functools.partial(AppRequestHandler, directory=str(ROOT))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage"],
        )
        yield browser
        browser.close()


@pytest.fixture
def context(browser):
    context = browser.new_context(service_workers="allow")
    try:
        yield context
    finally:
        context.close()


def wait_app_ready(page):
    page.wait_for_function(
        "() => document.body.dataset.appReady === 'true'",
        timeout=15_000,
    )


def start_new_journal_if_prompted(page):
    gate = page.locator("#firstRunModal.open")
    if gate.count():
        page.locator("#btnFirstRunNew").click()
        page.wait_for_function(
            "() => !document.querySelector('#firstRunModal.open')",
            timeout=5_000,
        )


@pytest.fixture
def page(context, app_server):
    page = context.new_page()
    page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
    page.wait_for_selector(".app-header h1")
    wait_app_ready(page)
    start_new_journal_if_prompted(page)
    return page


@pytest.fixture
def fresh_page(context, app_server):
    """A page that is not automatically advanced past the first-run gate."""
    page = context.new_page()
    page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
    page.wait_for_selector(".app-header h1")
    wait_app_ready(page)
    return page


@pytest.fixture
def app_url(app_server):
    return f"{app_server}/index.html"


def pytest_configure(config):
    config.addinivalue_line("markers", "slow: browser/service-worker tests")
