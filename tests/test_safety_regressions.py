from __future__ import annotations

import json

import pytest

from conftest import wait_app_ready
from test_backup import FAKE_FS_JS, TEST_STATE, read_fake_file
from test_storage import add_single_entry, legacy_state


def simple_state(measure: str = "Sicherungsmaßnahme", hours: float = 1.5) -> dict:
    return {
        "settings": {
            "userName": "Test",
            "regionName": "",
            "ftePercent": 100,
            "targetImmediatePercent": 70,
            "schwerpunkte": [],
            "basisModules": [],
            "activeModules": {},
            "quickNotes": [],
        },
        "entries": [
            {
                "id": "ent_safety_1",
                "date": "2026-11-27",
                "moduleId": "hf_verband",
                "mode": "immediate",
                "hours": hours,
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


def reload_ready(page):
    page.reload(wait_until="domcontentloaded")
    page.wait_for_selector(".app-header h1")
    wait_app_ready(page)


def test_first_run_gate_offers_restore_before_editing(fresh_page):
    gate = fresh_page.locator("#firstRunModal.open")
    assert gate.is_visible()
    assert gate.get_by_role("button", name="Sicherung wiederherstellen").count() == 1
    assert gate.get_by_role("button", name="JSON-Backup importieren").count() == 1
    assert gate.get_by_role("button", name="Neues Journal starten").count() == 1
    assert fresh_page.evaluate("firstRunGatePending") is True

    fresh_page.locator("#btnFirstRunNew").click()
    fresh_page.wait_for_timeout(200)
    assert not fresh_page.locator("#firstRunModal").evaluate(
        "el => el.classList.contains('open')"
    )
    assert fresh_page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')") is None


def test_first_run_connect_does_not_overwrite_existing_latest(fresh_page):
    fresh_page.evaluate(FAKE_FS_JS)
    fresh_page.evaluate(
        """async (state) => {
            const dir = await window.__fakeFs.getDirectoryHandle('Wirkungsjournal-Backups', { create: true });
            const handle = await dir.getFileHandle('Wirkungsjournal-latest.json', { create: true });
            const writable = await handle.createWritable();
            await writable.write(JSON.stringify(state));
            await writable.close();
        }""",
        TEST_STATE,
    )
    fresh_page.evaluate("async () => connectBackupForRecovery()")
    fresh_page.locator("#restoreBackupModal.open").wait_for(timeout=10_000)

    latest = json.loads(read_fake_file(fresh_page, "Wirkungsjournal-latest.json"))
    assert latest["entries"][0]["measureName"] == "Sicherungsmaßnahme"
    assert fresh_page.evaluate("firstRunGatePending") is True


def test_import_from_first_run_gate_works(fresh_page):
    imported = legacy_state(
        fresh_page.evaluate("toDateStr(new Date())"),
        "Import aus Startauswahl",
    )
    fresh_page.locator("#inputImportJson").set_input_files(
        {
            "name": "legacy.json",
            "mimeType": "application/json",
            "buffer": json.dumps(imported).encode("utf-8"),
        }
    )
    fresh_page.locator("#confirmModal.open").wait_for()
    fresh_page.locator("#btnConfirmOk").click()
    fresh_page.wait_for_timeout(800)

    assert not fresh_page.locator("#firstRunModal.open").is_visible()
    assert "Import aus Startauswahl" in fresh_page.locator("#entriesListContainer").inner_text()
    assert fresh_page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')")


def test_restore_from_first_run_gate_works(fresh_page):
    fresh_page.evaluate(FAKE_FS_JS)
    fresh_page.evaluate(
        """async (state) => {
            const dir = await window.__fakeFs.getDirectoryHandle('Wirkungsjournal-Backups', { create: true });
            const handle = await dir.getFileHandle('Wirkungsjournal-latest.json', { create: true });
            const writable = await handle.createWritable();
            await writable.write(JSON.stringify(state));
            await writable.close();
            await JournalStorage.setupBackupFolder();
        }""",
        TEST_STATE,
    )
    fresh_page.evaluate("async () => connectBackupForRecovery()")
    fresh_page.locator("#restoreBackupModal.open").wait_for()
    fresh_page.locator('[data-restore-kind="external"]').first.click()
    fresh_page.locator("#confirmModal.open").wait_for()
    fresh_page.locator("#btnConfirmOk").click()
    fresh_page.wait_for_timeout(1000)

    assert not fresh_page.locator("#firstRunModal.open").is_visible()
    assert "Sicherungsmaßnahme" in fresh_page.locator("#entriesListContainer").inner_text()


def test_corrupt_v5_prefers_newer_mirror_over_legacy_v4(page):
    add_single_entry(page, "NEUER Spiegelstand")
    page.wait_for_function(
        "() => JournalStorage.getStatus().mirror.ok === true",
        timeout=10_000,
    )
    date = page.evaluate("toDateStr(new Date())")
    page.evaluate(
        """(state) => localStorage.setItem('kja_wirkungsjournal_v4', JSON.stringify(state))""",
        legacy_state(date, "ALTER v4-Stand"),
    )
    page.evaluate("() => localStorage.setItem('kja_wirkungsjournal_v5', '{broken json')")
    reload_ready(page)

    text = page.locator("#entriesListContainer").inner_text()
    assert "NEUER Spiegelstand" in text
    assert "ALTER v4-Stand" not in text
    assert page.locator("#storageRecoveryPanel").is_visible()


def test_older_primary_does_not_hide_newer_mirror_after_failed_save(page):
    add_single_entry(page, "Alter lokaler Stand")
    page.wait_for_function(
        "() => JournalStorage.getStatus().mirror.ok === true",
        timeout=10_000,
    )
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
    add_single_entry(page, "Neuer Spiegelstand ohne localStorage")
    page.wait_for_function(
        """() => JournalStorage.getStatus().local.ok === false &&
                 JournalStorage.getStatus().mirror.ok === true""",
        timeout=10_000,
    )
    reload_ready(page)

    text = page.locator("#entriesListContainer").inner_text()
    assert "Neuer Spiegelstand ohne localStorage" in text
    assert page.locator("#storageRecoveryPanel").is_visible()


@pytest.mark.parametrize(
    "payload",
    [
        "{}",
        "null",
        "[]",
        '{"settings":{},"entries":"not-an-array","events":[]}',
        '{"settings":{},"entries":[],"events":"not-an-array"}',
    ],
)
def test_invalid_primary_shapes_are_quarantined(page, payload):
    page.evaluate(
        "(raw) => localStorage.setItem('kja_wirkungsjournal_v5', raw)",
        payload,
    )
    reload_ready(page)

    assert page.locator("#storageRecoveryPanel").is_visible()
    assert page.evaluate(
        """() => Object.keys(localStorage).some((key) =>
            key.startsWith('kja_wirkungsjournal_v5_corrupt_')
        )"""
    )
    assert page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')") == payload


def test_malformed_wrapped_import_is_rejected(page):
    add_single_entry(page, "Bleibt erhalten")
    page.locator("#inputImportJson").set_input_files(
        {
            "name": "malformed-wrap.json",
            "mimeType": "application/json",
            "buffer": b'{"__meta":{"format":"wirkungsjournal-backup"}}',
        }
    )
    page.wait_for_timeout(400)
    assert page.locator("#confirmModal").evaluate(
        "el => el.classList.contains('open')"
    ) is False
    assert "Bleibt erhalten" in page.locator("#entriesListContainer").inner_text()


def test_failed_save_does_not_advance_revision(page):
    before = page.evaluate("JournalStorage.getStatus().revision")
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
    result = page.evaluate(
        "async (state) => JournalStorage.save(state, 'edit')",
        simple_state("Nicht speicherbar"),
    )
    assert result["ok"] is False
    after = page.evaluate("JournalStorage.getStatus().revision")
    assert after == before


def test_latest_mirror_snapshot_is_listed_and_restorable(page):
    add_single_entry(page, "Spiegel neuest")
    page.wait_for_function(
        "() => JournalStorage.getStatus().mirror.ok === true",
        timeout=10_000,
    )
    snapshots = page.evaluate("async () => JournalStorage.listLocalSnapshots()")
    assert any(snapshot["id"] == "latest" for snapshot in snapshots)

    restored = page.evaluate(
        "async () => JournalStorage.restoreLocalSnapshot('latest')"
    )
    assert restored["state"]["entries"][0]["measureName"] == "Spiegel neuest"


def test_validate_backup_accepts_fnv_checksum(page):
    state = simple_state("FNV-Prüfung")
    result = page.evaluate(
        """async (state) => {
            const raw = JSON.stringify(state);
            let hash = 2166136261;
            for (let i = 0; i < raw.length; i += 1) {
                hash ^= raw.charCodeAt(i);
                hash = Math.imul(hash, 16777619);
            }
            const checksum = 'fnv1a-' + (hash >>> 0).toString(16);
            const text = JSON.stringify({
                ...state,
                __meta: {
                    format: 'wirkungsjournal-backup',
                    formatVersion: 1,
                    schemaVersion: 2,
                    appVersion: '1.0.0',
                    exportedAt: new Date().toISOString(),
                    reason: 'manual',
                    checksum,
                    counts: { entries: 1, events: 0, archives: 0, absences: 0, totalHours: 1.5 },
                },
            });
            return await JournalStorage.validateBackupText(text);
        }""",
        state,
    )
    assert result["checksumOk"] is True


def test_clear_all_aborts_without_any_preset_backup(page):
    add_single_entry(page, "Muss erhalten bleiben")
    before = page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')")
    page.evaluate(
        """() => {
            IDBObjectStore.prototype.put = function () {
                throw new DOMException('blocked', 'InvalidStateError');
            };
        }"""
    )
    result = page.evaluate(
        "async (state) => JournalStorage.clearAll(state)",
        simple_state("Muss erhalten bleiben"),
    )
    assert result["ok"] is False
    assert page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')") == before


def test_reset_writes_tombstone_and_purges_quarantine(page):
    page.evaluate("() => localStorage.setItem('kja_wirkungsjournal_v5', '{broken')")
    reload_ready(page)
    assert page.evaluate(
        """() => Object.keys(localStorage).some((key) =>
            key.startsWith('kja_wirkungsjournal_v5_corrupt_')
        )"""
    )
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    result = page.evaluate(
        "async (state) => JournalStorage.clearAll(state)",
        simple_state("Vor dem Reset"),
    )
    assert result["ok"] is True
    assert page.evaluate(
        """() => Object.keys(localStorage).some((key) =>
            key.startsWith('kja_wirkungsjournal_v5_corrupt_')
        )"""
    ) is False
    raw = page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5')")
    assert raw
    assert json.loads(raw)["entries"] == []
    meta = page.evaluate("localStorage.getItem('kja_wirkungsjournal_v5_meta')")
    assert meta
    assert json.loads(meta)["revision"] >= 1
    corrupt_count = page.evaluate(
        """async () => {
            return await new Promise((resolve) => {
                const request = indexedDB.open('wirkungsjournal-storage', 1);
                request.onsuccess = () => {
                    const transaction = request.result.transaction('corrupt', 'readonly');
                    const count = transaction.objectStore('corrupt').count();
                    count.onsuccess = () => resolve(count.result);
                    count.onerror = () => resolve(-1);
                };
                request.onerror = () => resolve(-1);
            });
        }"""
    )
    assert corrupt_count == 0


def test_backup_warning_hides_after_successful_backup(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    page.wait_for_timeout(400)
    assert not page.locator("#backupWarningBanner").is_visible()
    assert "Letzte erfolgreiche Sicherung" in page.locator("#backupStatusDetails").inner_text()


def test_backup_warning_stays_after_setup_without_success(page):
    page.evaluate(
        """() => {
            const dir = {
                name: 'Wirkungsjournal-Backups',
                queryPermission: async () => 'granted',
                requestPermission: async () => 'granted',
                values: async function* () {},
                getFileHandle: async () => ({
                    createWritable: async () => { throw new DOMException('blocked', 'NotAllowedError'); },
                }),
            };
            const parent = {
                name: 'Dokumente',
                getDirectoryHandle: async () => dir,
            };
            JournalStorage.configure({ directoryPicker: async () => parent });
        }"""
    )
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.wait_for_timeout(400)
    assert page.locator("#backupWarningBanner").is_visible()
    assert "noch nicht" in page.locator("#backupStatusDetails").inner_text().lower() or \
           "fehl" in page.locator("#backupStatusDetails").inner_text().lower()


def test_pending_backup_is_cancelled_by_manual_backup(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    old_state = simple_state("Alter Stand")
    new_state = simple_state("Neuer Stand")
    page.evaluate(
        "async (state) => JournalStorage.save(state, 'edit')",
        old_state,
    )
    page.evaluate(
        "async (state) => JournalStorage.writeBackup(state, 'manual')",
        new_state,
    )
    page.wait_for_timeout(1600)
    latest = json.loads(read_fake_file(page, "Wirkungsjournal-latest.json"))
    assert latest["entries"][0]["measureName"] == "Neuer Stand"


def test_import_save_failure_is_not_reported_as_success(page):
    add_single_entry(page, "Alter Stand")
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
    imported = legacy_state(
        page.evaluate("toDateStr(new Date())"),
        "Importierter Stand",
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
    page.wait_for_timeout(700)
    badge = page.locator("#saveStatusBadge")
    assert badge.evaluate("el => el.classList.contains('is-error')")
    assert "erfolgreich importiert" not in page.locator("#toastEl").inner_text()


def test_imported_svg_icon_is_not_executed(page):
    date = page.evaluate("toDateStr(new Date())")
    malicious = legacy_state(date, "Normaler Eintrag")
    malicious["settings"]["schwerpunkte"] = [
        {
            "id": "hf_verband",
            "label": "Verbandliche Kinder- und Jugendarbeit",
            "short": "Verbandlich",
            "icon": "⚑",
            "color": "#174e5b",
            "svgIcon": '<img src=x onerror="window.__xssSvg=1">',
            "active": True,
            "hasImmediateMediate": True,
            "hasImpactEvaluation": True,
            "isDefault": True,
        }
    ]
    page.evaluate(
        """(state) => {
            localStorage.removeItem('kja_wirkungsjournal_v5');
            localStorage.setItem('kja_wirkungsjournal_v4', JSON.stringify(state));
        }""",
        malicious,
    )
    reload_ready(page)
    page.wait_for_timeout(500)

    assert page.evaluate("window.__xssSvg") is None
    assert page.locator('#singleModuleChipContainer img[onerror]').count() == 0


@pytest.mark.parametrize(
    "mutator",
    [
        lambda state: state["entries"][0].update(
            {"id": 'x" onmouseover="window.__xssId=1'}
        ),
        lambda state: state["settings"]["schwerpunkte"].append(
            {
                "id": 'sp" onmouseover="window.__xssColor=1',
                "label": "Böse",
                "short": "Böse",
                "icon": "🧩",
                "color": "#174e5b",
            }
        ),
        lambda state: state["settings"]["schwerpunkte"].append(
            {
                "id": "sp_safe",
                "label": "Farbe",
                "short": "Farbe",
                "icon": "🧩",
                "color": 'red;background-image:url("javascript:window.__xssColor=2")',
            }
        ),
        lambda state: state["archives"].update(
            {
                "archive_1": {
                    "label": "Alt",
                    "entries": [
                        {"id": 'x" onmouseover="window.__xssArchive=1'}
                    ],
                    "events": [],
                }
            }
        ),
    ],
)
def test_unsafe_imported_ids_and_colors_are_rejected(page, mutator):
    date = page.evaluate("toDateStr(new Date())")
    malicious = legacy_state(date, "Unsicherer Eintrag")
    mutator(malicious)
    page.evaluate(
        """(state) => {
            localStorage.removeItem('kja_wirkungsjournal_v5');
            localStorage.setItem('kja_wirkungsjournal_v4', JSON.stringify(state));
        }""",
        malicious,
    )
    reload_ready(page)

    assert page.locator("#storageRecoveryPanel").is_visible()
    assert page.evaluate("window.__xssId") is None
    assert page.evaluate("window.__xssColor") is None


def test_malicious_backup_counts_are_not_rendered_as_html(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate(
        """async (state) => {
            const dir = await window.__fakeFs.getDirectoryHandle('Wirkungsjournal-Backups', { create: true });
            const handle = await dir.getFileHandle('Wirkungsjournal-latest.json', { create: true });
            const writable = await handle.createWritable();
            const payload = {
                ...state,
                __meta: {
                    format: 'wirkungsjournal-backup',
                    formatVersion: 1,
                    schemaVersion: 2,
                    appVersion: '1.0.0',
                    exportedAt: new Date().toISOString(),
                    reason: 'manual',
                    counts: {
                        entries: '<img src=x onerror="window.__xssCounts=1">',
                        events: '<img src=x onerror="window.__xssCounts=2">',
                    },
                },
            };
            await writable.write(JSON.stringify(payload));
            await writable.close();
        }""",
        TEST_STATE,
    )
    page.evaluate("openRestoreBackupModal()")
    page.locator("#restoreBackupModal.open").wait_for()
    page.wait_for_timeout(400)

    assert page.evaluate("window.__xssCounts") is None
    assert page.locator("#restoreBackupList img[onerror]").count() == 0


def test_missing_revision_metadata_warns_without_hiding_data(page):
    add_single_entry(page, "Bleibt trotz fehlender Revision")
    page.evaluate(
        """() => {
            const raw = localStorage.getItem('kja_wirkungsjournal_v5');
            const parsed = JSON.parse(raw);
            delete parsed.__meta;
            localStorage.setItem('kja_wirkungsjournal_v5', JSON.stringify(parsed));
            localStorage.removeItem('kja_wirkungsjournal_v5_meta');
        }"""
    )
    reload_ready(page)
    assert page.locator("#storageRecoveryPanel").is_visible()
    assert "Bleibt trotz fehlender Revision" in page.locator("#entriesListContainer").inner_text()


def test_external_freshness_detects_a_different_newer_backup(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    external_state = simple_state("Externer neuerer Stand")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        external_state,
    )
    check = page.evaluate(
        """async (state) => JournalStorage.compareExternalLatest(state)""",
        simple_state("Lokaler alter Stand"),
    )
    assert check["available"] is True
    assert check["different"] is True
    assert check["externalNewer"] is True

    same = page.evaluate(
        """async (state) => JournalStorage.compareExternalLatest(state)""",
        external_state,
    )
    assert same["different"] is False
    assert same["externalNewer"] is False


def test_list_backups_reports_checksum_status(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    backups = page.evaluate("async () => JournalStorage.listBackups()")
    assert backups
    assert any(backup.get("checksumOk") is True for backup in backups)


def test_last_successful_backup_time_survives_status_refresh(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    result = page.evaluate(
        """async () => {
            JournalStorage._status.backup.lastSuccessAt = null;
            await JournalStorage.refreshBackupStatus();
            return JournalStorage.getStatus().backup.lastSuccessAt;
        }"""
    )
    assert result


def test_restore_save_failure_is_not_reported_as_success(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    page.evaluate("openRestoreBackupModal()")
    page.locator("#restoreBackupModal.open").wait_for()
    page.locator('[data-restore-kind="external"]').first.click()
    page.locator("#confirmModal.open").wait_for()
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
    page.locator("#btnConfirmOk").click()
    page.wait_for_timeout(800)

    assert page.locator("#saveStatusBadge").evaluate("el => el.classList.contains('is-error')")
    assert "erfolgreich" not in page.locator("#toastEl").inner_text().lower()


def test_reset_tombstone_blocks_stale_window_save(context, app_server):
    from conftest import start_new_journal_if_prompted

    def open_started():
        page = context.new_page()
        page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
        wait_app_ready(page)
        start_new_journal_if_prompted(page)
        return page

    first = open_started()
    second = open_started()
    first.evaluate(FAKE_FS_JS)
    first.evaluate("async () => JournalStorage.setupBackupFolder()")
    result = first.evaluate(
        "async (state) => JournalStorage.clearAll(state)",
        simple_state("Vor dem Reset"),
    )
    assert result["ok"] is True

    stale = second.evaluate(
        "async (state) => JournalStorage.save(state, 'edit')",
        simple_state("Veraltetes Fenster"),
    )
    assert stale["ok"] is False
    assert stale["error"] == "stale-window"
    first.close()
    second.close()


def test_simultaneous_saves_are_serialized(app_server):
    import asyncio

    from playwright.async_api import async_playwright

    async def run():
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(
                headless=True,
                args=["--no-sandbox", "--disable-dev-shm-usage"],
            )
            context = await browser.new_context(service_workers="allow")
            pages = []
            for _ in range(2):
                page = await context.new_page()
                await page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
                await page.wait_for_function(
                    "() => document.body.dataset.appReady === 'true'",
                    timeout=15_000,
                )
                if await page.locator("#firstRunModal.open").count():
                    await page.locator("#btnFirstRunNew").click()
                pages.append(page)

            results = await asyncio.gather(
                pages[0].evaluate(
                    "async (state) => JournalStorage.save(state, 'edit')",
                    simple_state("Fenster A"),
                ),
                pages[1].evaluate(
                    "async (state) => JournalStorage.save(state, 'edit')",
                    simple_state("Fenster B"),
                ),
            )
            await browser.close()
            return results

    import threading

    box = {}

    def runner():
        box["results"] = asyncio.run(run())

    thread = threading.Thread(target=runner)
    thread.start()
    thread.join(timeout=120)
    assert not thread.is_alive()
    results = box["results"]
    assert sum(1 for result in results if result.get("ok")) == 1
    assert any(result.get("error") == "stale-window" for result in results)


def test_stale_window_cannot_write_backup(context, app_server):
    from conftest import start_new_journal_if_prompted

    def open_started():
        page = context.new_page()
        page.goto(f"{app_server}/index.html", wait_until="domcontentloaded")
        wait_app_ready(page)
        start_new_journal_if_prompted(page)
        return page

    first = open_started()
    second = open_started()
    add_single_entry(first, "Neuer Stand")
    second.locator("#storageConflictBanner:not(.hidden)").wait_for(timeout=10_000)
    second.evaluate(FAKE_FS_JS)
    second.evaluate("async () => JournalStorage.setupBackupFolder()")
    result = second.evaluate(
        "async (state) => JournalStorage.writeBackup(state, 'manual')",
        simple_state("Veraltete Sicherung"),
    )
    assert result["ok"] is False
    assert result["error"] == "stale-window"
    first.close()
    second.close()


def test_service_worker_deletes_only_its_own_caches():
    from conftest import ROOT

    source = (ROOT / "sw.js").read_text()
    assert "CACHE_PREFIX" in source
    assert "startsWith(CACHE_PREFIX)" in source


def test_build_script_stamps_service_worker_cache():
    import subprocess
    from conftest import ROOT

    subprocess.run(["bash", "scripts/build-dist.sh"], cwd=ROOT, check=True)
    built = (ROOT / "dist" / "sw.js").read_text()
    assert "__CACHE_VERSION__" not in built
    assert "wirkungsjournal-shell-" in built
