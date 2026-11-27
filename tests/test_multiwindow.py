from __future__ import annotations

import pytest

from conftest import start_new_journal_if_prompted, wait_app_ready
from test_storage import add_single_entry


def open_app(context, app_server):
    page = context.new_page()
    page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
    page.wait_for_selector(".app-header h1")
    wait_app_ready(page)
    start_new_journal_if_prompted(page)
    page.wait_for_selector("#entriesListContainer")
    return page


def test_second_window_shows_stale_warning_and_reloads(context, app_server):
    first = open_app(context, app_server)
    second = open_app(context, app_server)

    add_single_entry(first, "Aus Fenster A")

    second.locator("#storageConflictBanner:not(.hidden)").wait_for(timeout=10_000)
    second.locator("#btnReloadStaleWindow").click()
    second.wait_for_selector("#entriesListContainer")
    assert "Aus Fenster A" in second.locator("#entriesListContainer").inner_text()

    first.close()
    second.close()


def test_stale_window_cannot_overwrite_newer_state(context, app_server):
    first = open_app(context, app_server)
    second = open_app(context, app_server)

    add_single_entry(first, "Neuer Stand aus A")
    second.locator("#storageConflictBanner:not(.hidden)").wait_for(timeout=10_000)

    add_single_entry(second, "Veralteter Stand aus B")
    badge = second.locator("#saveStatusBadge")
    assert badge.evaluate("el => el.classList.contains('is-error')")
    assert "Nicht gespeichert" in badge.inner_text()

    second.locator("#btnReloadStaleWindow").click()
    second.wait_for_selector("#entriesListContainer")
    text = second.locator("#entriesListContainer").inner_text()
    assert "Neuer Stand aus A" in text
    assert "Veralteter Stand aus B" not in text

    first.close()
    second.close()


def test_manifest_prefers_existing_window(app_server, context):
    page = context.new_page()
    page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
    manifest = page.evaluate(
        """async () => {
            const link = document.querySelector('link[rel="manifest"]');
            return await (await fetch(link.href)).json();
        }"""
    )
    assert manifest["launch_handler"]["client_mode"] == "focus-existing"
    page.close()
