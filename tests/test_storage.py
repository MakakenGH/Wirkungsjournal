from __future__ import annotations

import json

import pytest

from conftest import ROOT


def add_single_entry(page, measure="Testmaßnahme", hours="1,5"):
    page.locator('#singleModuleChipContainer [data-mod-id="hf_verband"]').click()
    page.locator("#btnModeImmediate").click()
    page.locator("#entryMeasureInput").fill(measure)
    page.locator("#entryDurationInput").fill(hours)
    page.locator('#singleBlockFields button[type="submit"]').click()
    page.wait_for_timeout(150)


def legacy_state(date: str, measure: str = "Legacy-Maßnahme") -> dict:
    return {
        "settings": {
            "userName": "Test",
            "regionName": "",
            "ftePercent": 100,
            "targetImmediatePercent": 70,
            "schwerpunkte": [],
            "basisModules": [],
            "activeModules": {},
            "quickNotes": ["Fahrzeit"],
        },
        "entries": [
            {
                "id": "ent_legacy_1",
                "date": date,
                "moduleId": "hf_verband",
                "mode": "immediate",
                "hours": 1.5,
                "measureName": measure,
                "note": "",
                "eventId": None,
            }
        ],
        "events": [],
        "absences": {},
        "dayOverrides": {},
        "archives": {},
        "supervisorNotes": "",
    }


def test_storage_api_exists(page):
    assert page.evaluate("typeof window.JournalStorage === 'object'")
    for name in (
        "configure",
        "loadRawState",
        "save",
        "getStatus",
        "onStatus",
        "requestPersistentStorage",
        "quarantine",
    ):
        assert page.evaluate(f"typeof window.JournalStorage.{name}") == "function", name


def test_new_saves_use_v5_key_and_survive_reload(page):
    add_single_entry(page, "Neue Maßnahme")
    raw = page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')")
    assert raw, "new saves must go to the v5 key"
    saved = json.loads(raw)
    assert len(saved["entries"]) == 1
    assert saved["entries"][0]["measureName"] == "Neue Maßnahme"

    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#entriesListContainer")
    assert "Neue Maßnahme" in page.locator("#entriesListContainer").inner_text()


def test_legacy_v4_is_migrated_but_not_deleted(page):
    date = page.evaluate("toDateStr(new Date())")
    page.evaluate(
        """(state) => localStorage.setItem('kja_wirkungsjournal_v4', JSON.stringify(state))""",
        legacy_state(date),
    )
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#entriesListContainer")
    assert "Legacy-Maßnahme" in page.locator("#entriesListContainer").inner_text()
    assert page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')")
    assert page.evaluate("localStorage.getItem('kja_wirkungsjournal_v4')")


def test_corrupt_v5_is_quarantined_and_recovery_is_visible(page):
    date = page.evaluate("toDateStr(new Date())")
    page.evaluate(
        """(state) => {
            localStorage.setItem('kja_wirkungsjournal_v5', '{broken json');
            localStorage.setItem('kja_wirkungsjournal_v4', JSON.stringify(state));
        }""",
        legacy_state(date, "Wiederherstellbare Maßnahme"),
    )
    page.reload(wait_until="domcontentloaded")

    panel = page.locator("#storageRecoveryPanel")
    assert panel.is_visible(), "a corrupt storage state must not look like an empty journal"
    assert "Speicherstand" in panel.inner_text()
    assert page.evaluate(
        """() => Object.keys(localStorage).some((key) =>
            key.startsWith('kja_wirkungsjournal_v5_corrupt_')
        )"""
    )


def test_save_failure_is_visible_in_the_header(page):
    page.evaluate(
        """() => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (key === 'kja_wirkungsjournal_v5') {
                    throw new DOMException('Quota exceeded', 'QuotaExceededError');
                }
                return original.call(this, key, value);
            };
        }"""
    )
    add_single_entry(page, "Nicht speicherbar")
    badge = page.locator("#saveStatusBadge")
    assert badge.evaluate("el => el.classList.contains('is-error')")
    assert "Nicht gespeichert" in badge.inner_text()


def test_indexeddb_mirror_recovers_when_localstorage_is_missing(page):
    add_single_entry(page, "Aus dem Spiegel")
    page.wait_for_function(
        """() => window.JournalStorage &&
            window.JournalStorage.getStatus().mirror.ok === true""",
        timeout=10_000,
    )
    page.evaluate("localStorage.removeItem('kja_wirkungsjournal_v5')")
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector("#entriesListContainer")
    assert "Aus dem Spiegel" in page.locator("#entriesListContainer").inner_text()
    assert page.locator("#storageRecoveryPanel").is_visible()
