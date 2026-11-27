from __future__ import annotations

import json

import pytest


FAKE_FS_JS = r"""
() => {
    function makeDir(name) {
        const files = new Map();
        const dirs = new Map();
        const dir = {
            kind: "directory",
            name,
            async getDirectoryHandle(child, options = {}) {
                if (!dirs.has(child)) {
                    if (!options.create) throw new DOMException("Not found", "NotFoundError");
                    dirs.set(child, makeDir(child));
                }
                return dirs.get(child);
            },
            async getFileHandle(file, options = {}) {
                if (!files.has(file)) {
                    if (!options.create) throw new DOMException("Not found", "NotFoundError");
                    files.set(file, { kind: "file", name: file, content: "" });
                }
                const entry = files.get(file);
                return {
                    kind: "file",
                    name: file,
                    async getFile() {
                        return new File([entry.content], file, { type: "application/json" });
                    },
                    async createWritable() {
                        let buffer = "";
                        return {
                            async write(data) { buffer += String(data); },
                            async close() { entry.content = buffer; },
                        };
                    },
                };
            },
            async removeEntry(file) { files.delete(file); },
            async *values() {
                for (const [fileName, entry] of files) {
                    yield { kind: "file", name: fileName, entry };
                }
            },
            async queryPermission() { return "granted"; },
            async requestPermission() { return "granted"; },
            _files: files,
            _dirs: dirs,
        };
        return dir;
    }
    window.__fakeFs = makeDir("Dokumente");
    JournalStorage.configure({ directoryPicker: async () => window.__fakeFs });
    return true;
}
"""

TEST_STATE = {
    "settings": {"userName": "Test", "regionName": "", "ftePercent": 100},
    "entries": [
        {
            "id": "ent_backup_1",
            "date": "2026-11-27",
            "moduleId": "hf_verband",
            "mode": "immediate",
            "hours": 1.5,
            "measureName": "Sicherungsmaßnahme",
            "note": "Backup-Test",
            "eventId": None,
        }
    ],
    "events": [],
    "absences": {},
    "dayOverrides": {},
    "archives": {},
    "supervisorNotes": "",
}


def fake_files(page):
    return page.evaluate(
        """() => {
            const dir = window.__fakeFs._dirs.get('Wirkungsjournal-Backups');
            return Array.from(dir._files.keys());
        }"""
    )


def read_fake_file(page, name):
    return page.evaluate(
        """(name) => {
            const dir = window.__fakeFs._dirs.get('Wirkungsjournal-Backups');
            return dir._files.get(name).content;
        }""",
        name,
    )


def test_backup_api_exists(page):
    for name in (
        "setupBackupFolder",
        "reconnectBackupFolder",
        "writeBackup",
        "listBackups",
        "restoreBackup",
    ):
        assert page.evaluate(f"typeof window.JournalStorage.{name}") == "function", name
    assert page.locator("#backupWarningBanner").count() == 1
    assert page.locator("#btnSetupBackupFolder").count() == 1
    assert page.locator("#backupStatusDetails").count() == 1


def test_setup_and_write_latest_backup(page):
    page.evaluate(FAKE_FS_JS)
    result = page.evaluate("async () => JournalStorage.setupBackupFolder()")
    assert result["ok"], result
    assert "Wirkungsjournal-Backups" in result["folderName"]

    written = page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    assert written["ok"], written

    files = fake_files(page)
    assert "Wirkungsjournal-latest.json" in files
    raw = read_fake_file(page, "Wirkungsjournal-latest.json")
    payload = json.loads(raw)
    assert payload["entries"][0]["measureName"] == "Sicherungsmaßnahme"
    assert payload["__meta"]["format"] == "wirkungsjournal-backup"
    assert payload["__meta"]["checksum"]
    assert payload["__meta"]["counts"]["entries"] == 1
    assert "Wirkungsjournal-2026-11-27.json" in files


def test_restore_detects_checksum_mismatch(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )

    restored = page.evaluate(
        """async () => JournalStorage.restoreBackup('Wirkungsjournal-latest.json')"""
    )
    assert restored["checksumOk"] is True
    assert restored["state"]["entries"][0]["measureName"] == "Sicherungsmaßnahme"

    page.evaluate(
        """() => {
            const dir = window.__fakeFs._dirs.get('Wirkungsjournal-Backups');
            const file = dir._files.get('Wirkungsjournal-latest.json');
            const parsed = JSON.parse(file.content);
            parsed.entries[0].measureName = 'Manipuliert';
            file.content = JSON.stringify(parsed);
        }"""
    )
    tampered = page.evaluate(
        """async () => JournalStorage.restoreBackup('Wirkungsjournal-latest.json')"""
    )
    assert tampered["checksumOk"] is False
    assert tampered["state"]["entries"][0]["measureName"] == "Manipuliert"


def test_denied_permission_is_reported(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """() => {
            const dir = window.__fakeFs._dirs.get('Wirkungsjournal-Backups');
            dir.queryPermission = async () => 'denied';
            dir.requestPermission = async () => 'denied';
        }"""
    )
    result = page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    assert result["ok"] is False
    status = page.evaluate("() => JournalStorage.getStatus().backup")
    assert status["lastError"]
    assert status["permission"] in ("denied", "prompt")


def test_retention_keeps_recent_daily_files(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async () => {
            const dir = window.__fakeFs._dirs.get('Wirkungsjournal-Backups');
            for (let day = 1; day <= 35; day++) {
                const name = `Wirkungsjournal-2026-01-${String(day).padStart(2, '0')}.json`;
                const handle = await dir.getFileHandle(name, { create: true });
                const writable = await handle.createWritable();
                await writable.write(JSON.stringify({ entries: [] }));
                await writable.close();
            }
        }"""
    )
    page.evaluate(
        """async (state) => JournalStorage.writeBackup(state, 'manual')""",
        TEST_STATE,
    )
    files = fake_files(page)
    dailies = [
        name for name in files
        if name.startswith("Wirkungsjournal-2026-")
    ]
    assert len(dailies) <= 30


def test_save_triggers_backup(page):
    page.evaluate(FAKE_FS_JS)
    page.evaluate("async () => JournalStorage.setupBackupFolder()")
    page.evaluate(
        """async (state) => {
            JournalStorage.save(state, 'edit');
        }""",
        TEST_STATE,
    )
    page.wait_for_function(
        """() => {
            const dir = window.__fakeFs._dirs.get('Wirkungsjournal-Backups');
            const file = dir._files.get('Wirkungsjournal-latest.json');
            return Boolean(file && file.content);
        }""",
        timeout=10_000,
    )
    payload = json.loads(read_fake_file(page, "Wirkungsjournal-latest.json"))
    assert payload["entries"][0]["measureName"] == "Sicherungsmaßnahme"
