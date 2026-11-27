# Wirkungsjournal PWA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the single-file Wirkungsjournal into an installable, offline Windows PWA with verified local saves, an IndexedDB recovery mirror, and automatic external JSON backups.

**Architecture:** A static PWA (`index.html`, `manifest.webmanifest`, `sw.js`, `pwa.js`, `storage.js`, icons) hosted over HTTPS. `localStorage` stays the fast primary store; IndexedDB mirrors every save; a user-chosen folder receives automatic raw-state backups through the File System Access API. The UI keeps its existing German content and layout.

**Tech Stack:** Plain HTML/CSS/JavaScript, Web App Manifest, Service Worker, IndexedDB, File System Access API, Python + Playwright for browser tests, GitHub Pages for hosting.

**Spec:** `docs/superpowers/specs/2026-11-27-wirkungsjournal-pwa-design.md`

## Global Constraints

- No backend, no analytics, no external network requests at runtime.
- Data stays on the Windows device; backup files go only to the folder the user chooses.
- Keep the existing German UI and visual language; do not redesign the journal.
- The original `/home/niklas/Downloads/Wirkungsjournal.html` is never modified.
- PWA must work offline after the first successful load.
- Backups must remain importable into the old HTML app (raw state shape plus ignored `__meta`).
- Use `kja_wirkungsjournal_v5` for new primary storage; read legacy `kja_wirkungsjournal_v4` but do not delete it.
- Save failures must be visible, never silently reported as success.
- Target Windows 10/11 Edge/Chrome; File System Access features degrade to manual export elsewhere.

## Review Focus

1. **Cleared browser data:** after site data is wiped, the app must offer a recovery path and must not present an empty journal as if it were the user's data.
2. **Corrupt/partial JSON:** corrupt primary data is quarantined; the app never saves an empty default over it without confirmation.
3. **Backup permission/folder failure:** the UI shows a clear status, retries where possible, and manual JSON export still works.
4. **Multiple windows:** a save in one window must not silently overwrite a newer save from another.
5. **Service-worker update/offline:** the app shell loads offline and an update cannot erase or hide journal data.

---

### Task 1: PWA shell and installability

**Files:**
- Create: `manifest.webmanifest`, `sw.js`, `pwa.js`, `icons/*`
- Modify: `index.html` head and bottom script area
- Create: `tests/conftest.py`, `tests/test_pwa.py`, `requirements-dev.txt`

**Interfaces:**
- Produces: `window.Pwa.isStandalone(): boolean`
- Produces: `window.Pwa.canInstall(): boolean`
- Produces: `window.Pwa.promptInstall(): Promise<boolean>`
- Produces: `window.Pwa.onUpdateAvailable(cb): void`
- Produces: `window.Pwa.applyUpdate(): void`
- Produces: `window.Pwa.register(): void`

- [ ] **Step 1: Write the failing PWA tests**

Tests must assert: manifest link exists and parses; manifest has relative `start_url`/`scope`, `display: standalone`, 192/512 icons; service worker registers on localhost; offline reload still shows the app title; the install/update UI hooks exist.
- [ ] **Step 2: Run tests and verify they fail because manifest/SW/pwa.js do not exist.**
- [ ] **Step 3: Create manifest, icons, service worker, and `pwa.js`; wire them into `index.html`.**
- [ ] **Step 4: Run tests and verify they pass.**
- [ ] **Step 5: Commit.**

### Task 2: Verified local storage and recovery mirror

**Files:**
- Create: `storage.js`
- Modify: `index.html` (`loadState`, `saveState`, `init`, header/status UI, settings card)
- Create: `tests/test_storage.py`

**Interfaces:**
- Produces: `JournalStorage.configure(options): void`
- Produces: `JournalStorage.loadRawState(): Promise<{raw, source, error, key}>`
- Produces: `JournalStorage.save(state, reason): {ok, savedAt, error}`
- Produces: `JournalStorage.getStatus(): StorageStatus`
- Produces: `JournalStorage.onStatus(cb): void`
- Produces: `JournalStorage.requestPersistentStorage(): Promise<boolean>`
- Produces: `JournalStorage.quarantine(raw, error): Promise<void>`

- [ ] **Step 1: Write failing tests for v5 save/reload, corrupt-state quarantine, failed-save badge, and IndexedDB fallback.**
- [ ] **Step 2: Run tests and verify they fail for the expected missing behavior.**
- [ ] **Step 3: Implement `storage.js` and integrate it; make `init` async; add save/backup status badges and diagnostics.**
- [ ] **Step 4: Run tests and verify they pass.**
- [ ] **Step 5: Commit.**

### Task 3: Automatic external backup folder

**Files:**
- Modify: `storage.js`
- Modify: `index.html` (settings backup card and onboarding)
- Create: `tests/test_backup.py`

**Interfaces:**
- Produces: `JournalStorage.setupBackupFolder(): Promise<{ok, folderName, error}>`
- Produces: `JournalStorage.reconnectBackupFolder(): Promise<{ok, permission, error}>`
- Produces: `JournalStorage.writeBackup(state, reason): Promise<{ok, file, error}>`
- Produces: `JournalStorage.listBackups(): Promise<BackupInfo[]>`
- Produces: `JournalStorage.restoreBackup(name): Promise<{state, meta, checksumOk}>`
- Uses: injected `options.directoryPicker` for tests and `window.showDirectoryPicker` in production.

- [ ] **Step 1: Write failing tests using an in-memory fake directory handle: latest + daily files, `__meta`/checksum, restore, retention, permission failure.**
- [ ] **Step 2: Run tests and verify they fail.**
- [ ] **Step 3: Implement backup manager, onboarding, status card, and manual "Jetzt sichern".**
- [ ] **Step 4: Run tests and verify they pass.**
- [ ] **Step 5: Commit.**

### Task 4: Recovery, import/export, reset guard

**Files:**
- Modify: `storage.js`, `index.html`
- Modify: `tests/test_storage.py`, `tests/test_backup.py`
- Create: `tests/fixtures/legacy-backup.json`

**Interfaces:**
- Uses: `JournalStorage.listBackups`, `restoreBackup`, `writeBackup`.
- Produces: app-level `showRecoveryScreen()`, `importBackupFile(file)`, `exportBackup()`, `requestClearAllData()`.

- [ ] **Step 1: Write failing tests for legacy import counts, invalid import leaving state untouched, recovery restore, and reset requiring typed confirmation plus pre-reset backup.**
- [ ] **Step 2: Run tests and verify they fail.**
- [ ] **Step 3: Implement recovery screen, validated import/export, typed reset confirmation, and pre-action snapshots.**
- [ ] **Step 4: Run tests and verify they pass.**
- [ ] **Step 5: Commit.**

### Task 5: Multi-window safety

**Files:**
- Modify: `storage.js`, `index.html`, `manifest.webmanifest`
- Create: `tests/test_multiwindow.py`

**Interfaces:**
- Produces: storage revision in every saved payload.
- Produces: `storage`/`BroadcastChannel` listener that refreshes or warns.
- Manifest gets `launch_handler: { client_mode: "focus-existing" }`.

- [ ] **Step 1: Write a failing two-page test: save in page A, page B must show the new entry or an explicit stale-window warning.**
- [ ] **Step 2: Run tests and verify it fails.**
- [ ] **Step 3: Implement revision checks, cross-window notification, and stale-window handling.**
- [ ] **Step 4: Run tests and verify they pass.**
- [ ] **Step 5: Commit.**

### Task 6: PWA polish

**Files:**
- Modify: `index.html`, `pwa.js`, `sw.js`
- Modify: `tests/test_pwa.py`, `tests/test_storage.py`

**Interfaces:**
- Produces: hash routing for `#capture`, `#impact`, `#report`, `#settings`.
- Produces: `window.print()`-based report printing with print-only notes.
- Produces: install/update cards and offline indicator.

- [ ] **Step 1: Write failing tests for hash routing and print delegation.**
- [ ] **Step 2: Run tests and verify they fail.**
- [ ] **Step 3: Implement direct print, hash routing, install/update UI, and offline indicator.**
- [ ] **Step 4: Run tests and verify they pass.**
- [ ] **Step 5: Commit.**

### Task 7: Deployment, documentation, Windows acceptance

**Files:**
- Create: `.github/workflows/deploy-pages.yml`, `.github/workflows/test.yml`
- Create: `README.md`, `docs/BENUTZERHANDBUCH.md`, `docs/DATENSICHERHEIT.md`
- Modify: `tests/` as needed

- [ ] **Step 1: Add static deploy workflow publishing only app files and a CI test workflow.**
- [ ] **Step 2: Add German handover docs and the Windows acceptance checklist.**
- [ ] **Step 3: Run the full local test suite and a local HTTP smoke test.**
- [ ] **Step 4: Commit and tag `v1.0.0` after Windows acceptance is recorded.**

## Windows Acceptance Checklist

- [ ] Install via Edge; launch from Start menu/taskbar in standalone mode.
- [ ] Add an entry, close the app, reopen: entry present.
- [ ] Restart Windows, reopen: entry present.
- [ ] Disable network, launch app: app shell and data load.
- [ ] Select backup folder; verify `Wirkungsjournal-latest.json` exists and contains the entry.
- [ ] Clear Edge cookies/site data; relaunch; recovery screen appears; reconnect folder; restore; entry returns.
- [ ] Corrupt local storage deliberately; relaunch; recovery/quarantine path works.
- [ ] Import old JSON backup; counts and total hours match; pre-import backup exists.
- [ ] Print/PDF and CSV export work from the installed app.
- [ ] Deploy an update; update banner appears; data remains intact.
- [ ] Open two windows; save in one; the other refreshes or warns.
