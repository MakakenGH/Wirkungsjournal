# Wirkungsjournal PWA — Design

**Date:** 2026-11-27
**Status:** Approved for implementation

## Intent

Turn the single-file `Wirkungsjournal.html` into an installable Windows PWA that keeps all journal data on the device, works offline, and is protected against the failure modes that can wipe browser-managed storage.

## Why

The current app writes one JSON blob to `localStorage` under `kja_wirkungsjournal_v4`. That survives a normal restart, but it does not survive clearing cookies/site data, InPrivate use, a different browser/profile, or storage eviction. The save badge can also claim success after a failed write, and corrupt JSON is silently treated as an empty journal.

The coworker explicitly needs: a simple Windows desktop app, local/offline data, no loss on restart or browser-data cleanup, and a proper PWA.

## Chosen approach

A static PWA installed through Microsoft Edge, plus automatic JSON backups written to a user-chosen folder outside browser storage.

- **Primary storage:** `localStorage` (synchronous, fast) under a new versioned key.
- **Recovery mirror:** IndexedDB snapshots.
- **External safety net:** `Wirkungsjournal-Backups` folder selected through the File System Access API.
- **No backend, no analytics, no external requests, no data upload.**
- Backups retain the legacy raw state shape plus a `__meta` block, so they remain importable into the old HTML file in an emergency.

## Goals

- Installable PWA on Windows 10/11 Edge: Start menu, taskbar, standalone window.
- Fully offline after first load.
- Normal restart, app close, browser restart, and Windows restart preserve data.
- Clearing site data is recoverable through the external backup folder.
- Corrupt or missing local data never silently becomes an empty journal that overwrites the old data.
- Save failures are visible and actionable.
- Multiple app windows cannot silently overwrite each other.
- Print/PDF, CSV export, and JSON backup continue to work.

## Non-goals

- Multi-device sync.
- Server accounts or cloud storage.
- Encryption of the journal or backups.
- Native Windows installer (Tauri/Electron). The same web UI can be wrapped later if the browser-storage residual risk becomes unacceptable.
- Redesigning the journal's information architecture.

## Constraints

- Windows 10/11, current Microsoft Edge or Chrome.
- HTTPS (or localhost during development); a stable URL/origin is required.
- File System Access API for the backup folder; graceful fallback to manual export where unavailable.
- UI remains German.
- The original file in `/home/niklas/Downloads` is never modified.
- The PWA must remain a static site; deployment cannot require a Node build step at runtime.

## Approaches considered

1. **PWA + external backups (chosen).** Meets the PWA request and protects against browser storage loss with a folder outside the browser. Residual risk: if the user clears site data, never configures backups, and has no manual export, data is still lost.
2. **Tauri desktop app.** Strongest data safety, independent of browser storage, but not a PWA and requires a Windows build/signing pipeline.
3. **PWA only.** Simplest, but fails the data-safety requirement.

## Residual risk

With backups configured, data survives restarts, browser cleanup, and storage eviction. It is not mathematically guaranteed: losing the backup folder as well as browser storage loses the data. Onboarding makes backup setup part of first use and keeps a warning visible until it is done.
