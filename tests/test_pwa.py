from __future__ import annotations

import urllib.request

import pytest


def test_manifest_is_linked_and_valid(page):
    href = page.eval_on_selector('link[rel="manifest"]', "el => el.href")
    assert href, "the document must link a web app manifest"

    manifest = page.evaluate(
        """async (href) => {
            const response = await fetch(href);
            if (!response.ok) throw new Error(`manifest HTTP ${response.status}`);
            return await response.json();
        }""",
        href,
    )

    assert manifest["name"]
    assert manifest["short_name"]
    assert manifest["start_url"] in ("./", "./index.html")
    assert manifest["scope"] in ("./", "/")
    assert manifest["display"] == "standalone"
    assert manifest["theme_color"] == "#174e5b"
    assert manifest["background_color"] == "#f3f6f5"
    sizes = {icon["sizes"] for icon in manifest["icons"]}
    assert {"192x192", "512x512"} <= sizes
    assert any("maskable" in icon.get("purpose", "") for icon in manifest["icons"])


def test_manifest_icons_are_real_png_files(page, app_server):
    manifest = page.evaluate(
        """async () => {
            const link = document.querySelector('link[rel="manifest"]');
            return await (await fetch(link.href)).json();
        }"""
    )
    for icon in manifest["icons"]:
        url = f"{app_server}/{icon['src'].lstrip('./')}"
        with urllib.request.urlopen(url, timeout=5) as response:
            data = response.read(16)
        assert data.startswith(b"\x89PNG\r\n\x1a\n"), f"{icon['src']} is not a PNG"


def test_theme_color_meta(page):
    content = page.eval_on_selector('meta[name="theme-color"]', "el => el.content")
    assert content == "#174e5b"


def test_pwa_hooks_exist(page):
    assert page.evaluate("typeof window.Pwa === 'object'")
    for name in ("register", "isStandalone", "canInstall", "promptInstall", "onUpdateAvailable", "applyUpdate"):
        assert page.evaluate(f"typeof window.Pwa.{name}") == "function", name
    assert page.locator("#btnInstallApp").count() == 1
    assert page.locator("#pwaUpdateBanner").count() == 1


@pytest.mark.slow
def test_service_worker_registers(page):
    active = page.evaluate(
        """async () => {
            if (!('serviceWorker' in navigator)) return false;
            return await Promise.race([
                navigator.serviceWorker.ready.then((registration) =>
                    Boolean(registration.active || registration.waiting || registration.installing)
                ),
                new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
            ]);
        }"""
    )
    assert active


@pytest.mark.slow
def test_offline_reload_loads_app_shell(page, context, app_server):
    ready = page.evaluate(
        """async () => {
            if (!('serviceWorker' in navigator)) return false;
            return await Promise.race([
                navigator.serviceWorker.ready.then(() => true),
                new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
            ]);
        }"""
    )
    assert ready, "service worker did not become ready"
    page.wait_for_function(
        "() => navigator.serviceWorker.controller !== null",
        timeout=10_000,
    )
    context.set_offline(True)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".app-header h1")
    assert "Wirkungs" in page.locator(".app-header h1").inner_text()
    context.set_offline(False)
