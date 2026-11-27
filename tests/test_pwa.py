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


def test_install_settings_ui_exists(page):
    assert page.locator("#pwaInstallStatus").count() == 1
    assert page.locator("#btnInstallAppSettings").count() == 1
    assert page.locator("#btnCheckForUpdates").count() == 1
    assert page.evaluate("typeof Pwa.checkForUpdates") == "function"


def test_manifest_has_tab_shortcuts(page):
    manifest = page.evaluate(
        """async () => {
            const link = document.querySelector('link[rel="manifest"]');
            return await (await fetch(link.href)).json();
        }"""
    )
    urls = {shortcut["url"] for shortcut in manifest.get("shortcuts", [])}
    assert "./#capture" in urls
    assert "./#report" in urls
    assert "./#settings" in urls


def test_hash_routing_opens_report_tab(page, app_server):
    page.goto(f"{app_server}/index.html#report", wait_until="domcontentloaded")
    page.wait_for_selector("#tab-report.active")
    assert page.evaluate("location.hash") == "#report"


def test_tab_click_updates_hash(page):
    page.locator('.nav-tab[data-tab="settings"]').click()
    assert page.evaluate("location.hash") == "#settings"


def test_print_uses_window_print(page):
    page.locator('.nav-tab[data-tab="report"]').click()
    page.locator("#supervisorNotesInput").fill("Wichtige Notiz für den Ausdruck")
    page.evaluate(
        """() => {
            window.__printCalled = false;
            window.__openCalled = false;
            window.print = () => { window.__printCalled = true; };
            window.open = () => { window.__openCalled = true; return null; };
        }"""
    )
    page.evaluate("handlePrintReport()")
    assert page.evaluate("window.__printCalled") is True
    assert page.evaluate("window.__openCalled") is False
    assert "Wichtige Notiz für den Ausdruck" in page.locator("#supervisorNotesPrint").inner_text()


def test_print_media_hides_app_banners(page):
    page.emulate_media(media="print")
    for selector in (
        "#backupWarningBanner",
        "#storageRecoveryPanel",
        "#storageConflictBanner",
        "#pwaUpdateBanner",
    ):
        display = page.locator(selector).evaluate("el => getComputedStyle(el).display")
        assert display == "none", selector


def test_offline_badge_reacts_to_network(page, context):
    page.evaluate("window.dispatchEvent(new Event('offline'))")
    assert page.locator("#offlineBadge").is_visible()
    page.evaluate("window.dispatchEvent(new Event('online'))")
    assert not page.locator("#offlineBadge").is_visible()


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
