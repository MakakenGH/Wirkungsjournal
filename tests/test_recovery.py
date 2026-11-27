from __future__ import annotations

import json

import pytest

from test_backup import FAKE_FS_JS, TEST_STATE, fake_files
from test_storage import add_single_entry, legacy_state


def test_corrupt_storage_offers_restore_and_import(page):
    date = page.evaluate("toDateStr(new Date())")
    page.evaluate(
        """(state) => {
            localStorage.setItem('kja_wirkungsjournal_v5', '{broken');
            localStorage.setItem('kja_wirkungsjournal_v4', JSON.stringify(state));
        }""",
        legacy_state(date),
    )
    page.reload(wait_until="domcontentloaded")
    panel = page.locator("#storageRecoveryPanel")
    assert panel.is_visible()
    assert panel.get_by_role("button", name="Sicherung wiederherstellen").count() == 1
    assert panel.get_by_role("button", name="JSON-Backup importieren").count() == 1


def test_invalid_import_does_not_replace_existing_data(page):
    add_single_entry(page, "Bleibt erhalten")
    page.locator("#inputImportJson").set_input_files(
        {
            "name": "invalid.json",
            "mimeType": "application/json",
            "buffer": b'{"entries":"not-an-array","settings":{}}',
        }
    )
    page.wait_for_timeout(300)
    assert "Bleibt erhalten" in page.locator("#entriesListContainer").inner_text()
    assert page.locator("#confirmModal").evaluate("el => el.classList.contains('open')") is False


def test_legacy_import_replaces_state_and_creates_pre_import_snapshot(page):
    add_single_entry(page, "Alter Stand")
    imported = legacy_state(
        page.evaluate("toDateStr(new Date())"),
        "Importierter Stand",
    )
    imported["entries"].append(
        {
            **imported["entries"][0],
            "id": "ent_legacy_2",
            "measureName": "Zweiter Block",
            "hours": 0.5,
        }
    )
    page.locator("#inputImportJson").set_input_files(
        {
            "name": "legacy.json",
            "mimeType": "application/json",
            "buffer": json.dumps(imported).encode("utf-8"),
        }
    )
    page.locator("#confirmModal.open").wait_for()
    page.locator("#btnConfirmOk").click()
    page.wait_for_timeout(500)

    text = page.locator("#entriesListContainer").inner_text()
    assert "Importierter Stand" in text
    assert "Zweiter Block" in text
    assert "Alter Stand" not in text
    saved = json.loads(page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')"))
    assert len(saved["entries"]) == 2
    assert page.evaluate(
        """async () => (await JournalStorage.listLocalSnapshots())
            .some((snapshot) => snapshot.reason === 'pre-import')"""
    )


def test_clear_requires_typed_confirmation_and_keeps_pre_reset_backup(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    add_single_entry(page, "Vor dem Löschen")
    page.locator('.nav-tab[data-tab="settings"]').click()

    page.locator("#btnClearAllData").click()
    page.locator("#clearDataModal.open").wait_for()
    page.locator("#clearDataConfirmInput").fill("FALSCH")
    page.locator("#btnConfirmClearData").click()
    page.wait_for_timeout(200)
    assert "Vor dem Löschen" in page.locator("#entriesListContainer").inner_text()

    page.locator("#clearDataConfirmInput").fill("LÖSCHEN")
    page.locator("#btnConfirmClearData").click()
    page.wait_for_timeout(1200)

    assert "Noch keine Zeitblöcke" in page.locator("#entriesListContainer").inner_text()
    raw = page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')")
    assert raw is not None
    assert json.loads(raw)["entries"] == []
    assert page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5_meta')") is not None
    files = fake_files(page)
    assert any(name.startswith("Wirkungsjournal-pre-reset-") for name in files)
    assert page.evaluate(
        """async () => (await JournalStorage.listLocalSnapshots())
            .some((snapshot) => snapshot.reason === 'pre-reset')"""
    )


def test_external_backup_restore_from_recovery_modal(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )

    page.evaluate("openRestoreBackupModal()")
    page.locator("#restoreBackupModal.open").wait_for()
    assert "Wirkungsjournal-latest.json" in page.locator("#restoreBackupList").inner_text()

    page.locator('[data-restore-kind="external"]').first.click()
    page.locator("#confirmModal.open").wait_for()
    page.locator("#btnConfirmOk").click()
    page.wait_for_timeout(1000)

    assert "Sicherungsmaßnahme" in page.locator("#entriesListContainer").inner_text()
    assert page.locator("#restoreBackupModal").evaluate(
        "el => el.classList.contains('open')"
    ) is False


def test_export_payload_has_metadata_and_is_legacy_compatible(page):
    result = page.evaluate(
        """async (state) => JournalStorage.buildBackupFile(state, 'export')""",
        TEST_STATE,
    )
    text = result["text"]
    payload = json.loads(text)
    assert payload["__meta"]["format"] == "wirkungsjournal-backup"
    assert payload["entries"][0]["measureName"] == "Sicherungsmaßnahme"
    # The old app ignores __meta and reads the top-level state fields.
    assert payload["settings"]["userName"] == "Test"
