# Wirkungsjournal PWA

A static, installable Windows PWA for the **Wirkungs- & Arbeitszeitjournal**. All journal data stays on the device; no backend, no analytics, no runtime network requests.

## What changed

The original single HTML file stored the whole journal in one `localStorage` key. That survives a normal restart, but not cleared browser data, InPrivate use, a different browser/profile, or storage eviction. The PWA adds:

- Web App Manifest, service worker, icons, offline app shell and update prompt.
- Verified local saves with a visible error state instead of a misleading success badge.
- IndexedDB recovery snapshots.
- Automatic JSON backups to a user-chosen folder outside browser storage.
- A first-run/recovery gate that never treats a missing local store as an ordinary empty journal and never overwrites an existing backup on folder setup.
- Freshness-based recovery that prefers a newer internal mirror over an older legacy snapshot.
- Strict journal-shape, ID and color validation, trusted built-in SVG only, and a restrictive CSP.
- Recovery screen, validated import/export, typed reset confirmation and pre-action snapshots.
- Cross-window revision checks so a stale window cannot silently overwrite newer data.
- Hash routing (`#capture`, `#impact`, `#report`, `#settings`) and direct print/PDF support.

## Requirements

- Windows 10/11 with current Microsoft Edge or Chrome for installation.
- HTTPS hosting (GitHub Pages is the default) or `http://localhost` for development.
- A stable URL/origin. Changing the origin makes the app see a different browser storage.

## Local development

```bash
python3 -m http.server 8080
# open http://127.0.0.1:8080/
```

The service worker and File System Access API work on localhost. Use Edge or Chrome for the backup-folder flow. Firefox can run the journal but does not support the folder picker.

## Tests

```bash
python3 -m pip install --user --break-system-packages -r requirements-dev.txt
python3 -m playwright install chromium
python3 -m pytest tests/ -q
```

The tests cover the PWA shell, offline reload, verified storage, corrupt-state quarantine, IndexedDB recovery, automatic backups (with an in-memory folder handle), checksum validation, retention, import/export, reset guard, recovery UI and multi-window conflicts.

## Build the deployable artifact

```bash
bash scripts/build-dist.sh
```

Only the app files are copied to `dist/`; docs and tests are not published.

## Deploy

The workflow `.github/workflows/deploy-pages.yml` deploys `dist/` to GitHub Pages on every push to `main`.

1. Create a repository and push this project.
2. In GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Push to `main` (or run the workflow manually).
4. Open the published URL in Edge and install it via **Apps → Install this site as an app**.

The default URL is `https://<account>.github.io/<repository>/`. Do not rename the repository or change the origin after the coworker has started using the app; a changed origin means the browser storage appears empty. External backups can still be restored.

If public GitHub hosting is not acceptable, deploy the same `dist/` folder to Cloudflare Pages from a private repository or to an internal HTTPS server. The app is completely static.

## Data model

- **Primary:** `localStorage` key `kja_wirkungsjournal_v5`, written and read back on every save.
- **Legacy:** `kja_wirkungsjournal_v4` is read once for migration and left untouched.
- **Revision metadata:** `kja_wirkungsjournal_v5_meta`, used for cross-window conflict detection.
- **Recovery mirror:** IndexedDB database `wirkungsjournal-storage`, with `latest`, daily and recent snapshots plus `pre-import`, `pre-restore` and `pre-reset` snapshots.
- **External backups:** `Wirkungsjournal-Backups` folder chosen by the user, containing `Wirkungsjournal-latest.json`, daily files and pre-action snapshots.

Backups use the original raw journal shape plus a `__meta` block. The old HTML app ignores `__meta`, so a backup can be imported into the old file in an emergency.

## Important limitation

The app is still a PWA, so its primary storage belongs to the browser profile. Automatic backups are the safety net. If the user clears all site data, never configured the backup folder, and has no manual export, the data can still be lost. See `docs/DATENSICHERHEIT.md`.

## Windows acceptance

The manual checklist is in `docs/WINDOWS-ABNAHME.md`. It must be completed on the target Windows PC before the coworker relies on the app.
