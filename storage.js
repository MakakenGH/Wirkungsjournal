(function () {
  "use strict";

  const DEFAULTS = {
    storageKey: "kja_wirkungsjournal_v5",
    legacyKeys: ["kja_wirkungsjournal_v4"],
    dbName: "wirkungsjournal-storage",
    dbVersion: 1,
    appVersion: "1.0.0",
    backupFolderName: "Wirkungsjournal-Backups",
    directoryPicker: null,
  };

  const config = { ...DEFAULTS };

  const status = {
    local: { ok: true, savedAt: null, error: null, bytes: 0 },
    mirror: { ok: true, savedAt: null, error: null },
    backup: {
      configured: false,
      permission: "unknown",
      folderName: null,
      lastSuccessAt: null,
      lastError: null,
      pending: false,
    },
    persistent: { supported: false, granted: false },
    quota: { usage: null, quota: null },
    revision: 0,
    source: "none",
    recovery: null,
    conflict: null,
    lastLoad: null,
  };

  const writerId =
    "writer_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  const listeners = [];
  let dbPromise = null;
  let mirrorQueue = Promise.resolve();
  let backupDirHandle = null;
  let backupParentName = "";
  let backupTimer = null;
  let pendingBackup = null;

  const IMMEDIATE_BACKUP_REASONS = new Set([
    "manual",
    "import",
    "restore",
    "reset",
    "archive",
    "delete",
    "pre-import",
    "pre-restore",
    "pre-reset",
  ]);

  function nowIso() {
    return new Date().toISOString();
  }

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function emitStatus() {
    const snapshot = copy(status);
    listeners.slice().forEach((listener) => {
      try {
        listener(snapshot);
      } catch (error) {
        console.warn("JournalStorage status listener failed", error);
      }
    });
    window.dispatchEvent(
      new CustomEvent("journal-storage-status", { detail: snapshot })
    );
  }

  function configure(options) {
    if (!options) return;
    Object.keys(options).forEach((key) => {
      if (options[key] !== undefined) config[key] = options[key];
    });
  }

  function onStatus(callback) {
    if (typeof callback !== "function") return () => {};
    listeners.push(callback);
    callback(copy(status));
    return () => {
      const index = listeners.indexOf(callback);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  function getStatus() {
    return copy(status);
  }

  function safeGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function metaKey() {
    return config.storageKey + "_meta";
  }

  function readMeta() {
    const raw = safeGet(metaKey());
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (error) {
      return null;
    }
  }

  function openDb() {
    if (!("indexedDB" in window)) {
      return Promise.reject(new Error("IndexedDB ist nicht verfügbar."));
    }
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(config.dbName, config.dbVersion);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("snapshots")) {
          const store = db.createObjectStore("snapshots", { keyPath: "id" });
          store.createIndex("savedAt", "savedAt");
        }
        if (!db.objectStoreNames.contains("handles")) {
          db.createObjectStore("handles", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("corrupt")) {
          db.createObjectStore("corrupt", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB-Fehler"));
    });

    return dbPromise;
  }

  async function idbPut(storeName, value) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.objectStore(storeName).put(value);
      transaction.oncomplete = () => resolve(value);
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB-Schreibfehler"));
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB-Abbruch"));
    });
  }

  async function idbGet(storeName, key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readonly");
      const request = transaction.objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("IndexedDB-Lesefehler"));
    });
  }

  async function idbGetAll(storeName) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readonly");
      const request = transaction.objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error("IndexedDB-Lesefehler"));
    });
  }

  async function idbDelete(storeName, key) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.objectStore(storeName).delete(key);
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB-Löschfehler"));
    });
  }

  async function quarantine(raw, error, sourceKey) {
    const stamp = nowIso().replace(/[:.]/g, "-");
    const key = `${sourceKey || config.storageKey}_corrupt_${stamp}`;
    try {
      localStorage.setItem(key, raw);
    } catch (storageError) {
      // IndexedDB below is the fallback when localStorage is full.
    }
    try {
      await idbPut("corrupt", {
        id: key,
        raw,
        error: String(error || ""),
        savedAt: nowIso(),
      });
    } catch (dbError) {
      console.warn("Beschädigter Speicherstand konnte nicht gesichert werden:", dbError);
    }
    return key;
  }

  async function loadRawState() {
    const errors = [];
    let recovery = null;
    const savedMeta = readMeta();
    if (savedMeta && Number.isFinite(Number(savedMeta.revision))) {
      status.revision = Number(savedMeta.revision);
    }
    status.conflict = null;

    const primary = safeGet(config.storageKey);
    if (primary) {
      try {
        JSON.parse(primary);
        status.source = "local";
        status.recovery = null;
        status.lastLoad = nowIso();
        updateStatusMeta();
        emitStatus();
        return { raw: primary, source: "local", error: null, key: config.storageKey };
      } catch (error) {
        const quarantineKey = await quarantine(primary, error.message, config.storageKey);
        errors.push(`Der aktuelle Speicherstand war beschädigt (${error.message}).`);
        recovery = {
          type: "corrupt",
          message: `Der aktuelle Speicherstand war nicht lesbar. Die Rohdaten wurden als „${quarantineKey}“ gesichert.`,
        };
      }
    }

    for (const key of config.legacyKeys) {
      const raw = safeGet(key);
      if (!raw) continue;
      try {
        JSON.parse(raw);
        status.source = "legacy";
        status.recovery = recovery;
        status.lastLoad = nowIso();
        updateStatusMeta();
        emitStatus();
        return { raw, source: "legacy", error: errors.join(" ") || null, key };
      } catch (error) {
        const quarantineKey = await quarantine(raw, error.message, key);
        errors.push(`Auch der alte Speicherstand war beschädigt (${quarantineKey}).`);
      }
    }

    try {
      const snapshot = await idbGet("snapshots", "latest");
      if (snapshot && snapshot.raw) {
        JSON.parse(snapshot.raw);
        status.source = "indexeddb";
        status.recovery = recovery || {
          type: "mirror",
          message: `Der lokale Speicher war leer. Der Stand wurde aus der internen Sicherung vom ${snapshot.savedAt || "unbekannten Zeitpunkt"} wiederhergestellt.`,
        };
        status.lastLoad = nowIso();
        updateStatusMeta();
        emitStatus();
        return {
          raw: snapshot.raw,
          source: "indexeddb",
          error: errors.join(" ") || null,
          key: config.storageKey,
          snapshot,
        };
      }
    } catch (error) {
      errors.push(`Die interne Sicherung konnte nicht gelesen werden (${error.message}).`);
    }

    status.source = "none";
    status.recovery = recovery || (errors.length
      ? { type: "corrupt", message: errors.join(" ") }
      : null);
    status.lastLoad = nowIso();
    updateStatusMeta();
    emitStatus();
    return {
      raw: null,
      source: "none",
      error: errors.length ? errors.join(" ") : null,
      key: config.storageKey,
    };
  }

  function saveLocal(json) {
    const savedAt = nowIso();
    const remote = readMeta();
    if (
      remote &&
      remote.writerId &&
      remote.writerId !== writerId &&
      Number(remote.revision) > status.revision
    ) {
      const conflict = {
        type: "stale-window",
        remoteRevision: Number(remote.revision),
        localRevision: status.revision,
        remoteSavedAt: remote.savedAt || null,
      };
      status.conflict = conflict;
      status.local = {
        ok: false,
        savedAt: status.local.savedAt,
        error: "stale-window",
        bytes: json.length,
      };
      updateStatusMeta();
      emitStatus();
      return {
        ok: false,
        savedAt: status.local.savedAt,
        error: "stale-window",
        conflict,
        revision: status.revision,
      };
    }

    try {
      localStorage.setItem(config.storageKey, json);
      const readBack = localStorage.getItem(config.storageKey);
      if (readBack !== json) {
        throw new Error("Die Schreibverifikation ist fehlgeschlagen.");
      }
      status.local = {
        ok: true,
        savedAt,
        error: null,
        bytes: json.length,
      };
      status.source = "local";
      status.conflict = null;
      status.revision += 1;
      try {
        localStorage.setItem(
          metaKey(),
          JSON.stringify({
            revision: status.revision,
            savedAt,
            writerId,
          })
        );
      } catch (metaError) {
        // The journal itself is verified; revision metadata is best-effort.
      }
      updateStatusMeta();
      emitStatus();
      return { ok: true, savedAt, error: null, revision: status.revision };
    } catch (error) {
      status.local = {
        ok: false,
        savedAt: status.local.savedAt,
        error: error.message || String(error),
        bytes: json.length,
      };
      status.revision += 1;
      updateStatusMeta();
      emitStatus();
      return {
        ok: false,
        savedAt: status.local.savedAt,
        error: status.local.error,
        revision: status.revision,
      };
    }
  }

  async function pruneMirror() {
    const snapshots = await idbGetAll("snapshots");
    const dailies = snapshots
      .filter((item) => String(item.id).startsWith("daily-"))
      .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    const recents = snapshots
      .filter((item) => String(item.id).startsWith("recent-"))
      .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));

    await Promise.all([
      ...dailies.slice(14).map((item) => idbDelete("snapshots", item.id)),
      ...recents.slice(20).map((item) => idbDelete("snapshots", item.id)),
    ]);
  }

  function queueMirror(json, reason) {
    mirrorQueue = mirrorQueue
      .then(async () => {
        const savedAt = nowIso();
        const base = {
          raw: json,
          savedAt,
          reason: reason || "edit",
          revision: status.revision,
          appVersion: config.appVersion,
        };
        await idbPut("snapshots", { ...base, id: "latest" });
        await idbPut("snapshots", {
          ...base,
          id: `daily-${savedAt.slice(0, 10)}`,
        });
        await idbPut("snapshots", { ...base, id: `recent-${savedAt}` });
        await pruneMirror();
        await idbPut("meta", {
          id: "status",
          lastMirrorAt: savedAt,
          lastReason: reason || "edit",
          appVersion: config.appVersion,
        });
        status.mirror = { ok: true, savedAt, error: null };
        updateStatusMeta();
        emitStatus();
        return true;
      })
      .catch((error) => {
        status.mirror = {
          ok: false,
          savedAt: status.mirror.savedAt,
          error: error.message || String(error),
        };
        updateStatusMeta();
        emitStatus();
        return false;
      });
    return mirrorQueue;
  }

  function save(state, reason) {
    let json;
    try {
      json = JSON.stringify(state);
    } catch (error) {
      const failed = {
        ok: false,
        savedAt: status.local.savedAt,
        error: `Der Speicherstand konnte nicht serialisiert werden: ${error.message}`,
      };
      status.local = { ...status.local, ok: false, error: failed.error };
      emitStatus();
      return failed;
    }

    const result = saveLocal(json);
    // A stale window must not overwrite the newer mirror or external backup.
    if (result.error !== "stale-window") {
      // Even when localStorage fails, the mirror and the external backup
      // still receive the current state.
      queueMirror(json, reason);
      scheduleBackup(state, reason);
    }
    return result;
  }

  async function requestPersistentStorage() {
    if (!navigator.storage || typeof navigator.storage.persist !== "function") {
      status.persistent = { supported: false, granted: false };
      emitStatus();
      return false;
    }
    try {
      const granted = await navigator.storage.persist();
      status.persistent = { supported: true, granted: Boolean(granted) };
      await updateQuota();
      emitStatus();
      return Boolean(granted);
    } catch (error) {
      status.persistent = {
        supported: true,
        granted: false,
        error: error.message || String(error),
      };
      emitStatus();
      return false;
    }
  }

  async function updateQuota() {
    if (!navigator.storage || typeof navigator.storage.estimate !== "function") return;
    try {
      const estimate = await navigator.storage.estimate();
      status.quota = {
        usage: estimate.usage || 0,
        quota: estimate.quota || 0,
      };
    } catch (error) {
      // Quota information is diagnostic only.
    }
  }

  async function refreshEnvironment() {
    if (navigator.storage && typeof navigator.storage.persisted === "function") {
      try {
        status.persistent = {
          supported: true,
          granted: Boolean(await navigator.storage.persisted()),
        };
      } catch (error) {
        status.persistent = { supported: true, granted: false };
      }
    } else {
      status.persistent = { supported: false, granted: false };
    }
    await updateQuota();
    await refreshBackupStatus();
    emitStatus();
  }

  function updateStatusMeta() {
    status.updatedAt = nowIso();
  }

  async function checksum(text) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      const digest = await window.crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(text)
      );
      return (
        "sha256-" +
        Array.from(new Uint8Array(digest))
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("")
      );
    }
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return "fnv1a-" + (hash >>> 0).toString(16);
  }

  function countState(state) {
    const entries = Array.isArray(state.entries) ? state.entries : [];
    return {
      entries: entries.length,
      events: Array.isArray(state.events) ? state.events.length : 0,
      archives:
        state.archives && typeof state.archives === "object"
          ? Object.keys(state.archives).length
          : 0,
      absences:
        state.absences && typeof state.absences === "object"
          ? Object.keys(state.absences).length
          : 0,
      totalHours:
        Math.round(
          entries.reduce((sum, entry) => sum + (Number(entry.hours) || 0), 0) * 100
        ) / 100,
    };
  }

  async function buildBackupPayload(state, reason) {
    const raw = JSON.stringify(state);
    const meta = {
      format: "wirkungsjournal-backup",
      formatVersion: 1,
      schemaVersion: 2,
      appVersion: config.appVersion,
      exportedAt: nowIso(),
      reason: reason || "manual",
      checksum: await checksum(raw),
      counts: countState(state),
    };
    return {
      raw: JSON.stringify({ ...state, __meta: meta }),
      meta,
    };
  }

  function directoryPicker() {
    if (typeof config.directoryPicker === "function") return config.directoryPicker;
    if (typeof window.showDirectoryPicker === "function") {
      return () =>
        window.showDirectoryPicker({
          id: "wirkungsjournal-backup",
          mode: "readwrite",
          startIn: "documents",
        });
    }
    return null;
  }

  async function queryBackupPermission(handle) {
    if (!handle || typeof handle.queryPermission !== "function") return "granted";
    try {
      return await handle.queryPermission({ mode: "readwrite" });
    } catch (error) {
      return "denied";
    }
  }

  async function refreshBackupStatus() {
    if (!backupDirHandle) {
      try {
        const saved = await idbGet("handles", "backupDir");
        if (saved && saved.handle) {
          backupDirHandle = saved.handle;
          backupParentName = saved.parentName || "";
          status.backup = {
            ...status.backup,
            configured: true,
            folderName:
              saved.folderName ||
              `${backupParentName ? backupParentName + " / " : ""}${saved.handle.name}`,
          };
        }
      } catch (error) {
        // No stored handle is a valid first-run state.
      }
    }

    if (backupDirHandle) {
      const permission = await queryBackupPermission(backupDirHandle);
      status.backup = {
        ...status.backup,
        configured: true,
        permission,
        folderName:
          status.backup.folderName ||
          `${backupParentName ? backupParentName + " / " : ""}${backupDirHandle.name}`,
      };
    } else {
      status.backup = {
        ...status.backup,
        configured: false,
        permission: "unknown",
      };
    }
    updateStatusMeta();
    emitStatus();
    return copy(status.backup);
  }

  async function getBackupDir(requestPermission) {
    if (!backupDirHandle) await refreshBackupStatus();
    if (!backupDirHandle) return null;

    let permission = await queryBackupPermission(backupDirHandle);
    if (
      permission !== "granted" &&
      requestPermission &&
      typeof backupDirHandle.requestPermission === "function"
    ) {
      try {
        permission = await backupDirHandle.requestPermission({ mode: "readwrite" });
      } catch (error) {
        permission = "denied";
      }
    }

    status.backup = { ...status.backup, permission };
    if (permission !== "granted") {
      emitStatus();
      return null;
    }
    return backupDirHandle;
  }

  async function setupBackupFolder() {
    const picker = directoryPicker();
    if (!picker) {
      status.backup = {
        ...status.backup,
        configured: false,
        lastError: "Der Browser unterstützt keine Ordnerauswahl. Nutze den JSON-Export.",
      };
      emitStatus();
      return { ok: false, error: status.backup.lastError };
    }

    try {
      const parent = await picker();
      if (!parent) throw new Error("Kein Ordner ausgewählt.");
      const dir = await parent.getDirectoryHandle(config.backupFolderName, {
        create: true,
      });
      backupDirHandle = dir;
      backupParentName = parent.name || "";
      const folderName = `${backupParentName ? backupParentName + " / " : ""}${dir.name}`;

      try {
        await idbPut("handles", {
          id: "backupDir",
          handle: dir,
          parentName: backupParentName,
          folderName,
          savedAt: nowIso(),
        });
      } catch (error) {
        // In-memory handles (and some test doubles) cannot be structured-cloned.
      }

      status.backup = {
        ...status.backup,
        configured: true,
        permission: "granted",
        folderName,
        lastError: null,
      };
      updateStatusMeta();
      emitStatus();
      return { ok: true, folderName };
    } catch (error) {
      const message =
        error && error.name === "AbortError"
          ? "Ordnerauswahl abgebrochen."
          : error.message || String(error);
      status.backup = {
        ...status.backup,
        lastError: message,
      };
      emitStatus();
      return { ok: false, error: message };
    }
  }

  async function reconnectBackupFolder() {
    if (!backupDirHandle) await refreshBackupStatus();
    if (!backupDirHandle) {
      return { ok: false, error: "Noch kein Sicherungsordner eingerichtet." };
    }
    const dir = await getBackupDir(true);
    if (!dir) {
      return {
        ok: false,
        error: "Der Zugriff auf den Sicherungsordner wurde nicht erlaubt.",
        permission: status.backup.permission,
      };
    }
    emitStatus();
    return { ok: true, permission: "granted" };
  }

  async function writeTextFile(dir, name, text) {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
  }

  function backupFileName(reason, date) {
    const pad = (value) => String(value).padStart(2, "0");
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const stamp =
      `${day}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
    const safeReason = String(reason || "manual")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "manual";
    return {
      daily: `Wirkungsjournal-${day}.json`,
      snapshot: `Wirkungsjournal-${safeReason}-${stamp}.json`,
    };
  }

  async function pruneBackups(dir) {
    const names = [];
    for await (const entry of dir.values()) {
      if (entry.kind === "file" && entry.name.endsWith(".json")) {
        names.push(entry.name);
      }
    }

    const daily = names
      .filter((name) => /^Wirkungsjournal-\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort();
    const pre = names
      .filter((name) => /^Wirkungsjournal-pre-/.test(name))
      .sort();
    const manual = names
      .filter((name) => /^Wirkungsjournal-manual-/.test(name))
      .sort();

    const toDelete = [
      ...daily.slice(0, Math.max(0, daily.length - 30)),
      ...pre.slice(0, Math.max(0, pre.length - 20)),
      ...manual.slice(0, Math.max(0, manual.length - 10)),
    ];

    for (const name of toDelete) {
      try {
        await dir.removeEntry(name);
      } catch (error) {
        // Retention is best-effort; never fail a backup because cleanup failed.
      }
    }
  }

  async function writeBackup(state, reason) {
    const dir = await getBackupDir(false);
    if (!dir) {
      const message = status.backup.configured
        ? `Zugriff auf den Sicherungsordner fehlt (${status.backup.permission}).`
        : "Noch kein Sicherungsordner eingerichtet.";
      status.backup = { ...status.backup, lastError: message, pending: false };
      emitStatus();
      return { ok: false, error: message };
    }

    let payload;
    try {
      payload = await buildBackupPayload(state, reason);
    } catch (error) {
      status.backup = {
        ...status.backup,
        lastError: error.message || String(error),
        pending: false,
      };
      emitStatus();
      return { ok: false, error: status.backup.lastError };
    }

    const date = new Date();
    const names = backupFileName(reason, date);
    const warnings = [];

    try {
      await writeTextFile(dir, "Wirkungsjournal-latest.json", payload.raw);
    } catch (error) {
      status.backup = {
        ...status.backup,
        lastError: error.message || String(error),
        pending: false,
      };
      emitStatus();
      return { ok: false, error: status.backup.lastError };
    }

    try {
      await writeTextFile(dir, names.daily, payload.raw);
    } catch (error) {
      warnings.push(`Tagesdatei: ${error.message || error}`);
    }

    const reasonText = String(reason || "manual");
    if (
      IMMEDIATE_BACKUP_REASONS.has(reasonText) ||
      reasonText.startsWith("pre-")
    ) {
      try {
        await writeTextFile(dir, names.snapshot, payload.raw);
      } catch (error) {
        warnings.push(`Schnappschuss: ${error.message || error}`);
      }
    }

    try {
      await pruneBackups(dir);
    } catch (error) {
      warnings.push(`Aufräumen: ${error.message || error}`);
    }

    const savedAt = nowIso();
    status.backup = {
      ...status.backup,
      configured: true,
      permission: "granted",
      lastSuccessAt: savedAt,
      lastError: warnings.length ? warnings.join(" ") : null,
      pending: false,
      lastFile: "Wirkungsjournal-latest.json",
    };
    try {
      await idbPut("meta", {
        id: "backupStatus",
        lastBackupAt: savedAt,
        file: status.backup.lastFile,
        folderName: status.backup.folderName,
      });
    } catch (error) {
      // Status persistence is diagnostic only.
    }
    updateStatusMeta();
    emitStatus();
    return {
      ok: true,
      file: "Wirkungsjournal-latest.json",
      savedAt,
      meta: payload.meta,
      warnings,
    };
  }

  async function listBackups() {
    const dir = await getBackupDir(false);
    if (!dir) return [];
    const backups = [];
    for await (const entry of dir.values()) {
      if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
      try {
        const handle = await dir.getFileHandle(entry.name);
        const file = await handle.getFile();
        const text = await file.text();
        const parsed = JSON.parse(text);
        const meta = parsed && parsed.__meta ? parsed.__meta : null;
        backups.push({
          name: entry.name,
          exportedAt: meta ? meta.exportedAt : null,
          reason: meta ? meta.reason : "unknown",
          counts: meta ? meta.counts : countState(parsed),
          size: text.length,
          valid: true,
          hasChecksum: Boolean(meta && meta.checksum),
        });
      } catch (error) {
        backups.push({
          name: entry.name,
          valid: false,
          error: error.message || String(error),
        });
      }
    }
    return backups.sort((a, b) =>
      String(b.exportedAt || b.name).localeCompare(String(a.exportedAt || a.name))
    );
  }

  async function buildBackupFile(state, reason) {
    const payload = await buildBackupPayload(state, reason || "export");
    return { text: payload.raw, meta: payload.meta };
  }

  function parseBackupText(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error("Die Datei ist kein gültiges JSON.");
    }

    if (parsed && parsed.__meta && parsed.__meta.format === "wirkungsjournal-backup") {
      const { __meta, ...state } = parsed;
      return {
        state,
        meta: __meta,
        checksumOk: null,
        wrapped: true,
      };
    }

    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.entries) ||
      !parsed.settings ||
      typeof parsed.settings !== "object"
    ) {
      throw new Error("Die Datei enthält keine gültige Journal-Sicherung.");
    }
    return { state: parsed, meta: null, checksumOk: null, wrapped: false };
  }

  async function validateBackupText(text) {
    const result = parseBackupText(text);
    if (result.wrapped && result.meta && result.meta.checksum) {
      const actual = await checksum(JSON.stringify(result.state));
      result.checksumOk = result.meta.checksum === actual;
    }
    return result;
  }

  async function restoreBackup(name) {
    const dir = await getBackupDir(false);
    if (!dir) throw new Error("Sicherungsordner ist nicht verfügbar.");
    const handle = await dir.getFileHandle(name);
    const file = await handle.getFile();
    const text = await file.text();
    return validateBackupText(text);
  }

  async function preserveSnapshot(state, reason) {
    const raw = JSON.stringify(state);
    const savedAt = nowIso();
    const id = `${reason || "snapshot"}-${savedAt}`;
    await idbPut("snapshots", {
      id,
      raw,
      savedAt,
      reason: reason || "snapshot",
      revision: status.revision,
      appVersion: config.appVersion,
      counts: countState(state),
    });
    return { ok: true, id, savedAt };
  }

  async function listLocalSnapshots() {
    try {
      const snapshots = await idbGetAll("snapshots");
      return snapshots
        .filter(
          (snapshot) =>
            snapshot.id !== "latest" &&
            !String(snapshot.id).startsWith("daily-") &&
            !String(snapshot.id).startsWith("recent-")
        )
        .map((snapshot) => ({
          id: snapshot.id,
          savedAt: snapshot.savedAt,
          reason: snapshot.reason || "snapshot",
          counts: snapshot.counts || null,
          size: (snapshot.raw || "").length,
        }))
        .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
    } catch (error) {
      return [];
    }
  }

  async function restoreLocalSnapshot(id) {
    const snapshot = await idbGet("snapshots", id);
    if (!snapshot || !snapshot.raw) {
      throw new Error("Die lokale Sicherung wurde nicht gefunden.");
    }
    const parsed = parseBackupText(snapshot.raw);
    return {
      state: parsed.state,
      meta: {
        format: "wirkungsjournal-local-snapshot",
        exportedAt: snapshot.savedAt,
        reason: snapshot.reason || "",
        counts: snapshot.counts || countState(parsed.state),
      },
      checksumOk: null,
    };
  }

  async function clearAll(state) {
    let preserved = null;
    let preservedError = null;
    try {
      preserved = await preserveSnapshot(state, "pre-reset");
    } catch (error) {
      preservedError = error.message || String(error);
    }

    let backup = { ok: false, skipped: true };
    if (status.backup.configured) {
      backup = await writeBackup(state, "pre-reset");
    }

    try {
      localStorage.removeItem(config.storageKey);
      localStorage.removeItem(metaKey());
      config.legacyKeys.forEach((key) => {
        try {
          localStorage.removeItem(key);
        } catch (error) {
          // Best-effort legacy cleanup.
        }
      });
    } catch (error) {
      // The mirror and external backup may still be intact.
    }

    try {
      const snapshots = await idbGetAll("snapshots");
      const keepPrefixes = ["pre-reset-", "pre-import-", "pre-restore-"];
      await Promise.all(
        snapshots
          .filter((snapshot) => !keepPrefixes.some((prefix) => String(snapshot.id).startsWith(prefix)))
          .map((snapshot) => idbDelete("snapshots", snapshot.id))
      );
    } catch (error) {
      // Keep going: the external backup is the durable safety net.
    }

    status.local = { ok: true, savedAt: null, error: null, bytes: 0 };
    status.mirror = { ok: true, savedAt: null, error: null };
    status.source = "none";
    status.revision += 1;
    status.recovery = null;
    updateStatusMeta();
    emitStatus();
    return {
      ok: true,
      preserved,
      preservedError,
      backup,
    };
  }

  function scheduleBackup(state, reason) {
    if (!status.backup.configured) {
      return Promise.resolve({ ok: false, skipped: true });
    }

    let snapshot;
    try {
      snapshot = JSON.parse(JSON.stringify(state));
    } catch (error) {
      return Promise.resolve({ ok: false, error: error.message });
    }

    const reasonText = String(reason || "edit");
    if (IMMEDIATE_BACKUP_REASONS.has(reasonText) || reasonText.startsWith("pre-")) {
      return writeBackup(snapshot, reasonText);
    }

    pendingBackup = { state: snapshot, reason: reasonText };
    status.backup = { ...status.backup, pending: true };
    emitStatus();
    clearTimeout(backupTimer);
    backupTimer = setTimeout(() => {
      const pending = pendingBackup;
      pendingBackup = null;
      status.backup = { ...status.backup, pending: false };
      if (pending) {
        writeBackup(pending.state, pending.reason);
      } else {
        emitStatus();
      }
    }, 1200);
    return Promise.resolve({ ok: true, scheduled: true });
  }

  window.JournalStorage = {
    configure,
    loadRawState,
    save,
    getStatus,
    onStatus,
    requestPersistentStorage,
    quarantine,
    refreshEnvironment,
    setupBackupFolder,
    reconnectBackupFolder,
    refreshBackupStatus,
    writeBackup,
    listBackups,
    restoreBackup,
    buildBackupFile,
    parseBackupText,
    validateBackupText,
    preserveSnapshot,
    listLocalSnapshots,
    restoreLocalSnapshot,
    clearAll,
    _config: config,
    _status: status,
  };

  refreshEnvironment();
})();
