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
  let backupQueue = Promise.resolve();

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

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function isSafeId(value) {
    return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
  }

  function isSafeColor(value) {
    return typeof value === "string" && /^#[0-9a-fA-F]{3,8}$/.test(value);
  }

  function validateJournalState(state) {
    if (!isPlainObject(state)) {
      return { ok: false, error: "Der Speicherstand ist kein Journal-Objekt." };
    }
    if (!isPlainObject(state.settings)) {
      return { ok: false, error: "Die Einstellungen fehlen oder sind ungültig." };
    }
    if (!Array.isArray(state.entries)) {
      return { ok: false, error: "Die Zeitblöcke fehlen oder sind keine Liste." };
    }
    if (!Array.isArray(state.events)) {
      return { ok: false, error: "Die Projekte fehlen oder sind keine Liste." };
    }
    if (state.absences != null && !isPlainObject(state.absences)) {
      return { ok: false, error: "Die Abwesenheiten sind ungültig." };
    }
    if (state.dayOverrides != null && !isPlainObject(state.dayOverrides)) {
      return { ok: false, error: "Die Tages-Sollwerte sind ungültig." };
    }
    if (state.archives != null && !isPlainObject(state.archives)) {
      return { ok: false, error: "Die Archive sind ungültig." };
    }
    if (state.supervisorNotes != null && typeof state.supervisorNotes !== "string") {
      return { ok: false, error: "Die Gesprächsnotizen sind ungültig." };
    }

    const settings = state.settings;
    if (settings.quickNotes != null && !Array.isArray(settings.quickNotes)) {
      return { ok: false, error: "Die Schnell-Notizen sind ungültig." };
    }
    if (settings.schwerpunkte != null && !Array.isArray(settings.schwerpunkte)) {
      return { ok: false, error: "Die Schwerpunkte sind ungültig." };
    }
    if (settings.basisModules != null && !Array.isArray(settings.basisModules)) {
      return { ok: false, error: "Die Basis-Module sind ungültig." };
    }

    for (const item of settings.schwerpunkte || []) {
      if (!isPlainObject(item)) return { ok: false, error: "Ein Schwerpunkt ist ungültig." };
      if (item.id != null && !isSafeId(item.id)) {
        return { ok: false, error: "Ein Schwerpunkt enthält eine unsichere ID." };
      }
      if (item.color != null && !isSafeColor(item.color)) {
        return { ok: false, error: "Ein Schwerpunkt enthält eine unsichere Farbe." };
      }
    }
    for (const item of settings.basisModules || []) {
      if (!isPlainObject(item)) return { ok: false, error: "Ein Basis-Modul ist ungültig." };
      if (item.id != null && !isSafeId(item.id)) {
        return { ok: false, error: "Ein Basis-Modul enthält eine unsichere ID." };
      }
      if (item.color != null && !isSafeColor(item.color)) {
        return { ok: false, error: "Ein Basis-Modul enthält eine unsichere Farbe." };
      }
    }

    for (const [index, entry] of state.entries.entries()) {
      if (!isPlainObject(entry)) {
        return { ok: false, error: `Zeitblock ${index + 1} ist ungültig.` };
      }
      if (entry.id != null && !isSafeId(entry.id)) {
        return { ok: false, error: `Zeitblock ${index + 1} enthält eine unsichere ID.` };
      }
      if (entry.moduleId != null && !isSafeId(entry.moduleId)) {
        return { ok: false, error: `Zeitblock ${index + 1} enthält ein unsicheres Modul.` };
      }
      if (entry.eventId != null && !isSafeId(entry.eventId)) {
        return { ok: false, error: `Zeitblock ${index + 1} enthält eine unsichere Projekt-ID.` };
      }
      if (entry.mode != null && !["immediate", "mediate", "neutral"].includes(entry.mode)) {
        return { ok: false, error: `Zeitblock ${index + 1} enthält eine unbekannte Zuordnung.` };
      }
      if (entry.impact != null) {
        if (!isPlainObject(entry.impact)) {
          return { ok: false, error: `Zeitblock ${index + 1} enthält ungültige Wirkungsdaten.` };
        }
        if (entry.impact.ampel != null && !["green", "yellow", "red"].includes(entry.impact.ampel)) {
          return { ok: false, error: `Zeitblock ${index + 1} enthält eine unbekannte Ampel.` };
        }
      }
    }

    for (const [index, event] of state.events.entries()) {
      if (!isPlainObject(event)) {
        return { ok: false, error: `Projekt ${index + 1} ist ungültig.` };
      }
      if (event.id != null && !isSafeId(event.id)) {
        return { ok: false, error: `Projekt ${index + 1} enthält eine unsichere ID.` };
      }
      if (event.moduleId != null && !isSafeId(event.moduleId)) {
        return { ok: false, error: `Projekt ${index + 1} enthält ein unsicheres Modul.` };
      }
      if (event.ampel != null && !["green", "yellow", "red"].includes(event.ampel)) {
        return { ok: false, error: `Projekt ${index + 1} enthält eine unbekannte Ampel.` };
      }
    }

    for (const [key, archive] of Object.entries(state.archives || {})) {
      if (!isSafeId(key)) {
        return { ok: false, error: "Ein Archiv enthält einen unsicheren Schlüssel." };
      }
      if (!isPlainObject(archive)) {
        return { ok: false, error: "Ein Archiv ist ungültig." };
      }
      if (archive.entries != null && !Array.isArray(archive.entries)) {
        return { ok: false, error: "Ein Archiv enthält ungültige Zeitblöcke." };
      }
      if (archive.events != null && !Array.isArray(archive.events)) {
        return { ok: false, error: "Ein Archiv enthält ungültige Projekte." };
      }
      for (const entry of archive.entries || []) {
        if (!isPlainObject(entry)) {
          return { ok: false, error: "Ein archivierter Zeitblock ist ungültig." };
        }
        if (entry.id != null && !isSafeId(entry.id)) {
          return { ok: false, error: "Ein archivierter Zeitblock enthält eine unsichere ID." };
        }
        if (entry.moduleId != null && !isSafeId(entry.moduleId)) {
          return { ok: false, error: "Ein archivierter Zeitblock enthält ein unsicheres Modul." };
        }
        if (entry.eventId != null && !isSafeId(entry.eventId)) {
          return { ok: false, error: "Ein archivierter Zeitblock enthält eine unsichere Projekt-ID." };
        }
      }
      for (const event of archive.events || []) {
        if (!isPlainObject(event)) {
          return { ok: false, error: "Ein archiviertes Projekt ist ungültig." };
        }
        if (event.id != null && !isSafeId(event.id)) {
          return { ok: false, error: "Ein archiviertes Projekt enthält eine unsichere ID." };
        }
        if (event.moduleId != null && !isSafeId(event.moduleId)) {
          return { ok: false, error: "Ein archiviertes Projekt enthält ein unsicheres Modul." };
        }
      }
    }

    for (const [key, value] of Object.entries(state.absences || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || typeof value !== "string") {
        return { ok: false, error: "Ein Abwesenheitseintrag ist ungültig." };
      }
    }
    for (const [key, value] of Object.entries(state.dayOverrides || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(Number(value))) {
        return { ok: false, error: "Ein Tages-Sollwert ist ungültig." };
      }
    }

    return { ok: true };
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

  function readMetaInfo() {
    const primary = safeGet(config.storageKey);
    if (primary) {
      try {
        const parsed = JSON.parse(primary);
        if (
          isPlainObject(parsed) &&
          isPlainObject(parsed.__meta) &&
          Number.isFinite(Number(parsed.__meta.revision))
        ) {
          return { meta: parsed.__meta, error: null };
        }
      } catch (error) {
        // The primary may be corrupt; the separate meta key can still help.
      }
    }

    const raw = safeGet(metaKey());
    if (!raw) return { meta: null, error: null };
    try {
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed) && Number.isFinite(Number(parsed.revision))) {
        return { meta: parsed, error: null };
      }
      return { meta: null, error: "Die Revisionsdaten des Speicherstands sind unlesbar." };
    } catch (error) {
      return { meta: null, error: "Die Revisionsdaten des Speicherstands sind unlesbar." };
    }
  }

  function readMeta() {
    return readMetaInfo().meta;
  }

  function noteExternalChange() {
    const remote = readMeta();
    if (
      remote &&
      remote.writerId &&
      remote.writerId !== writerId &&
      Number(remote.revision) > status.revision
    ) {
      status.conflict = {
        type: "stale-window",
        remoteRevision: Number(remote.revision),
        localRevision: status.revision,
        remoteSavedAt: remote.savedAt || null,
      };
      status.local = {
        ok: false,
        savedAt: status.local.savedAt,
        error: "stale-window",
        bytes: status.local.bytes || 0,
      };
      updateStatusMeta();
      emitStatus();
      return copy(status.conflict);
    }
    return null;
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

  async function idbClear(storeName) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.objectStore(storeName).clear();
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB-Löschfehler"));
    });
  }

  async function quarantine(raw, error, sourceKey) {
    const prefix = `${sourceKey || config.storageKey}_corrupt_`;
    const stamp = nowIso().replace(/[:.]/g, "-");
    const key = `${prefix}${stamp}`;

    try {
      for (let index = 0; index < localStorage.length; index += 1) {
        const existingKey = localStorage.key(index);
        if (
          existingKey &&
          existingKey.startsWith(prefix) &&
          localStorage.getItem(existingKey) === raw
        ) {
          return { key: existingKey, stored: true, duplicate: true };
        }
      }
    } catch (error) {
      // Fall through and try to create a new copy.
    }

    let storedLocal = false;
    let storedIndexedDb = false;
    try {
      localStorage.setItem(key, raw);
      storedLocal = true;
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
      storedIndexedDb = true;
    } catch (dbError) {
      console.warn("Beschädigter Speicherstand konnte nicht in IndexedDB gesichert werden:", dbError);
    }

    return {
      key,
      stored: storedLocal || storedIndexedDb,
      localStorage: storedLocal,
      indexedDb: storedIndexedDb,
    };
  }

  function isAutoSnapshotId(id) {
    const value = String(id);
    return value === "latest" || value.startsWith("daily-") || value.startsWith("recent-");
  }

  async function getNewestAutoSnapshot() {
    try {
      const snapshots = await idbGetAll("snapshots");
      const candidates = snapshots
        .filter((snapshot) => snapshot.raw && isAutoSnapshotId(snapshot.id))
        .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
      for (const snapshot of candidates) {
        try {
          const parsed = JSON.parse(snapshot.raw);
          if (validateJournalState(parsed).ok) return snapshot;
        } catch (error) {
          // Try the next snapshot.
        }
      }
    } catch (error) {
      // The caller reports the missing mirror.
    }
    return null;
  }

  async function loadRawState() {
    const errors = [];
    let recovery = null;
    const metaInfo = readMetaInfo();
    const savedMeta = metaInfo.meta;
    if (savedMeta && Number.isFinite(Number(savedMeta.revision))) {
      status.revision = Number(savedMeta.revision);
    }
    if (metaInfo.error) {
      recovery = { type: "meta", message: metaInfo.error };
      errors.push(metaInfo.error);
    }
    status.conflict = null;

    const primary = safeGet(config.storageKey);
    let primaryState = null;
    if (primary) {
      try {
        const parsed = JSON.parse(primary);
        const validation = validateJournalState(parsed);
        if (!validation.ok) throw new Error(validation.error);
        primaryState = parsed;
        if (!savedMeta && !safeGet(metaKey())) {
          recovery = recovery || {
            type: "meta",
            message:
              "Die Revisionsdaten des Speicherstands fehlen. Die Konfliktprüfung wird beim nächsten Speichern neu aufgebaut.",
          };
        }
      } catch (error) {
        const quarantined = await quarantine(primary, error.message, config.storageKey);
        errors.push(`Der aktuelle Speicherstand war beschädigt (${error.message}).`);
        recovery = {
          type: "corrupt",
          message: quarantined.stored
            ? `Der aktuelle Speicherstand war nicht lesbar. Die Rohdaten wurden als „${quarantined.key}“ gesichert.`
            : `Der aktuelle Speicherstand war nicht lesbar und konnte nicht zusätzlich gesichert werden. Bitte nicht überschreiben.`,
        };
      }
    }

    let snapshot = null;
    try {
      snapshot = await getNewestAutoSnapshot();
    } catch (error) {
      errors.push(`Die interne Sicherung konnte nicht gelesen werden (${error.message}).`);
    }

    const snapshotRevision = snapshot ? Number(snapshot.revision) || 0 : 0;
    if (primaryState) {
      const localRevision = savedMeta ? Number(savedMeta.revision) : null;
      const snapshotIsNewer =
        Boolean(snapshot) &&
        (localRevision == null
          ? snapshotRevision > 0
          : snapshotRevision > localRevision);

      if (snapshotIsNewer) {
        status.revision = Math.max(status.revision, snapshotRevision);
        status.source = "indexeddb";
        status.recovery = recovery || {
          type: "mirror-newer",
          message: `Der lokale Speicher war älter als die interne Sicherung. Der neuere Stand vom ${snapshot.savedAt || "unbekannten Zeitpunkt"} wurde geladen.`,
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

      status.source = "local";
      status.recovery = recovery;
      status.lastLoad = nowIso();
      updateStatusMeta();
      emitStatus();
      return {
        raw: primary,
        source: "local",
        error: errors.join(" ") || null,
        key: config.storageKey,
      };
    }

    if (snapshot) {
      status.revision = Math.max(status.revision, snapshotRevision);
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

    for (const key of config.legacyKeys) {
      const raw = safeGet(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        const validation = validateJournalState(parsed);
        if (!validation.ok) throw new Error(validation.error);
        status.source = "legacy";
        status.recovery = recovery;
        status.lastLoad = nowIso();
        updateStatusMeta();
        emitStatus();
        return { raw, source: "legacy", error: errors.join(" ") || null, key };
      } catch (error) {
        const quarantined = await quarantine(raw, error.message, key);
        errors.push(
          quarantined.stored
            ? `Auch der alte Speicherstand war beschädigt (${quarantined.key}).`
            : "Auch der alte Speicherstand war beschädigt und konnte nicht gesichert werden."
        );
      }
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
      error: errors.join(" ") || null,
      key: config.storageKey,
    };
  }

  async function performSave(state, reason) {
    const remoteInfo = readMetaInfo();
    const remote = remoteInfo.meta;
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
        bytes: 0,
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

    const nextRevision = status.revision + 1;
    const savedAt = nowIso();
    let json;
    try {
      json = JSON.stringify({
        ...state,
        __meta: {
          revision: nextRevision,
          savedAt,
          writerId,
          appVersion: config.appVersion,
        },
      });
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
      status.revision = nextRevision;
      try {
        localStorage.setItem(
          metaKey(),
          JSON.stringify({ revision: nextRevision, savedAt, writerId })
        );
      } catch (metaError) {
        // The journal itself carries __meta; the separate key is best-effort.
      }
      updateStatusMeta();
      emitStatus();
      // The mirror and external backup receive the successful state.
      queueMirror(json, reason, nextRevision);
      scheduleBackup(state, reason);
      return { ok: true, savedAt, error: null, revision: nextRevision };
    } catch (error) {
      // Keep the live revision unchanged, but give the mirror a recovery
      // revision so a later load can prefer the state that never reached
      // localStorage.
      const mirrorRevision = Math.max(nextRevision, status.revision + 1);
      status.local = {
        ok: false,
        savedAt: status.local.savedAt,
        error: error.message || String(error),
        bytes: json.length,
      };
      updateStatusMeta();
      emitStatus();
      queueMirror(json, reason, mirrorRevision);
      scheduleBackup(state, reason);
      return {
        ok: false,
        savedAt: status.local.savedAt,
        error: status.local.error,
        revision: status.revision,
        mirrorRevision,
      };
    }
  }

  async function save(state, reason) {
    const run = () => performSave(state, reason);
    if (navigator.locks && typeof navigator.locks.request === "function") {
      try {
        return await navigator.locks.request("wirkungsjournal-save", run);
      } catch (error) {
        return {
          ok: false,
          savedAt: status.local.savedAt,
          error: `Speichern konnte nicht serialisiert werden: ${error.message}`,
        };
      }
    }
    return run();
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

  function localDayId(isoDate) {
    const date = new Date(isoDate);
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function queueMirror(json, reason, revision) {
    mirrorQueue = mirrorQueue
      .then(async () => {
        const savedAt = nowIso();
        const base = {
          raw: json,
          savedAt,
          reason: reason || "edit",
          revision: Number.isFinite(Number(revision))
            ? Number(revision)
            : status.revision,
          appVersion: config.appVersion,
        };
        await idbPut("snapshots", { ...base, id: "latest" });
        await idbPut("snapshots", {
          ...base,
          id: `daily-${localDayId(savedAt)}`,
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

  async function sha256(text) {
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

  function fnv1a(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return "fnv1a-" + (hash >>> 0).toString(16);
  }

  async function checksum(text) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      return sha256(text);
    }
    return fnv1a(text);
  }

  async function checksumMatches(text, expected) {
    if (!expected || typeof expected !== "string") return null;
    if (expected.startsWith("fnv1a-")) {
      return fnv1a(text) === expected;
    }
    if (expected.startsWith("sha256-")) {
      if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) {
        return null;
      }
      return (await sha256(text)) === expected;
    }
    return false;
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
    // Snapshot once so a live state mutation during the async checksum cannot
    // make the checksum and the written payload disagree.
    const snapshot = JSON.parse(JSON.stringify(state));
    const raw = JSON.stringify(snapshot);
    const meta = {
      format: "wirkungsjournal-backup",
      formatVersion: 1,
      schemaVersion: 2,
      appVersion: config.appVersion,
      exportedAt: nowIso(),
      reason: reason || "manual",
      checksum: await checksum(raw),
      counts: countState(snapshot),
    };
    return {
      raw: JSON.stringify({ ...snapshot, __meta: meta }),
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
    try {
      const savedStatus = await idbGet("meta", "backupStatus");
      if (savedStatus && savedStatus.lastBackupAt) {
        status.backup = {
          ...status.backup,
          lastSuccessAt: savedStatus.lastBackupAt,
          folderName: status.backup.folderName || savedStatus.folderName || null,
        };
      }
    } catch (error) {
      // Backup status metadata is diagnostic only.
    }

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
      const dir =
        parent.name === config.backupFolderName
          ? parent
          : await parent.getDirectoryHandle(config.backupFolderName, {
              create: true,
            });
      backupDirHandle = dir;
      backupParentName = parent.name || "";
      const folderName =
        backupParentName && backupParentName !== dir.name
          ? `${backupParentName} / ${dir.name}`
          : dir.name;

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
      `${day}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, "0")}`;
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
    const otherSnapshots = names
      .filter(
        (name) =>
          /^Wirkungsjournal-/.test(name) &&
          name !== "Wirkungsjournal-latest.json" &&
          !/^Wirkungsjournal-\d{4}-\d{2}-\d{2}\.json$/.test(name) &&
          !/^Wirkungsjournal-pre-/.test(name) &&
          !/^Wirkungsjournal-manual-/.test(name)
      )
      .sort();

    const toDelete = [
      ...daily.slice(0, Math.max(0, daily.length - 30)),
      ...pre.slice(0, Math.max(0, pre.length - 20)),
      ...manual.slice(0, Math.max(0, manual.length - 10)),
      ...otherSnapshots.slice(0, Math.max(0, otherSnapshots.length - 20)),
    ];

    for (const name of toDelete) {
      try {
        await dir.removeEntry(name);
      } catch (error) {
        // Retention is best-effort; never fail a backup because cleanup failed.
      }
    }
  }

  async function readLatestBackupCounts(dir) {
    try {
      const handle = await dir.getFileHandle("Wirkungsjournal-latest.json");
      const file = await handle.getFile();
      const text = await file.text();
      const parsed = JSON.parse(text);
      return parsed && parsed.__meta && parsed.__meta.counts
        ? parsed.__meta.counts
        : countState(parsed);
    } catch (error) {
      return null;
    }
  }

  function writeBackup(state, reason) {
    clearTimeout(backupTimer);
    backupTimer = null;
    pendingBackup = null;
    status.backup = { ...status.backup, pending: false };

    let snapshot;
    try {
      snapshot = JSON.parse(JSON.stringify(state));
    } catch (error) {
      return Promise.resolve({ ok: false, error: error.message || String(error) });
    }

    backupQueue = backupQueue
      .then(() => performBackup(snapshot, reason))
      .catch((error) => {
        const message = error.message || String(error);
        status.backup = { ...status.backup, lastError: message, pending: false };
        emitStatus();
        return { ok: false, error: message };
      });
    return backupQueue;
  }

  async function performBackup(state, reason) {
    if (status.conflict) {
      const message = "Dieses Fenster ist nicht mehr aktuell; Sicherung wurde nicht überschrieben.";
      status.backup = { ...status.backup, lastError: message, pending: false };
      emitStatus();
      return { ok: false, error: "stale-window" };
    }

    const dir = await getBackupDir(false);
    if (!dir) {
      const message = status.backup.configured
        ? `Zugriff auf den Sicherungsordner fehlt (${status.backup.permission}).`
        : "Noch kein Sicherungsordner eingerichtet.";
      status.backup = { ...status.backup, lastError: message, pending: false };
      emitStatus();
      return { ok: false, error: message };
    }

    const counts = countState(state);
    const existingCounts = await readLatestBackupCounts(dir);
    const allowedEmptyReasons = new Set(["pre-reset", "reset", "new-journal"]);
    if (
      counts.entries === 0 &&
      counts.events === 0 &&
      existingCounts &&
      (Number(existingCounts.entries) > 0 || Number(existingCounts.events) > 0) &&
      !allowedEmptyReasons.has(String(reason || ""))
    ) {
      const message =
        "Der aktuelle Stand ist leer; die vorhandene Sicherung würde überschrieben. Sicherung wurde nicht geschrieben.";
      status.backup = { ...status.backup, lastError: message, pending: false };
      emitStatus();
      return { ok: false, error: "empty-would-overwrite" };
    }

    status.backup = { ...status.backup, pending: true };
    emitStatus();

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

  async function compareExternalLatest(state) {
    const dir = await getBackupDir(false);
    if (!dir) {
      return { available: false, different: false, externalNewer: false };
    }
    try {
      const handle = await dir.getFileHandle("Wirkungsjournal-latest.json");
      const file = await handle.getFile();
      const text = await file.text();
      const parsed = JSON.parse(text);
      const meta = parsed && parsed.__meta ? parsed.__meta : null;
      const { __meta, ...externalState } = parsed;
      const externalChecksum = await checksum(JSON.stringify(externalState));
      const localChecksum = await checksum(JSON.stringify(state));
      const different = externalChecksum !== localChecksum;
      const externalAt = meta && typeof meta.exportedAt === "string"
        ? meta.exportedAt
        : null;
      const localAt = status.local.savedAt || null;
      const externalNewer =
        different &&
        Boolean(externalAt) &&
        (!localAt || String(externalAt) > String(localAt));
      return {
        available: true,
        different,
        externalNewer,
        externalAt,
        localAt,
        counts: meta && meta.counts ? meta.counts : countState(externalState),
      };
    } catch (error) {
      return {
        available: false,
        different: false,
        externalNewer: false,
        error: error.message || String(error),
      };
    }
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
        const rawCounts = meta && meta.counts;
        const counts = isPlainObject(rawCounts)
          ? {
              entries: Number(rawCounts.entries) || 0,
              events: Number(rawCounts.events) || 0,
              archives: Number(rawCounts.archives) || 0,
              absences: Number(rawCounts.absences) || 0,
              totalHours: Number(rawCounts.totalHours) || 0,
            }
          : countState(parsed);
        let checksumOk = null;
        if (meta && meta.checksum) {
          const { __meta, ...state } = parsed;
          checksumOk = await checksumMatches(JSON.stringify(state), meta.checksum);
        }
        backups.push({
          name: entry.name,
          exportedAt: meta && typeof meta.exportedAt === "string" ? meta.exportedAt : null,
          reason: meta && typeof meta.reason === "string" ? meta.reason : "unknown",
          counts,
          size: text.length,
          valid: true,
          checksumOk,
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
      const validation = validateJournalState(state);
      if (!validation.ok) throw new Error(validation.error);
      return {
        state,
        meta: __meta,
        checksumOk: null,
        wrapped: true,
      };
    }

    const validation = validateJournalState(parsed);
    if (!validation.ok) {
      throw new Error(validation.error || "Die Datei enthält keine gültige Journal-Sicherung.");
    }
    return { state: parsed, meta: null, checksumOk: null, wrapped: false };
  }

  async function validateBackupText(text) {
    const result = parseBackupText(text);
    if (result.wrapped && result.meta && result.meta.checksum) {
      result.checksumOk = await checksumMatches(
        JSON.stringify(result.state),
        result.meta.checksum
      );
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
        .filter((snapshot) => Boolean(snapshot.raw))
        .map((snapshot) => {
          const id = String(snapshot.id);
          let reason = snapshot.reason || "";
          if (!reason) {
            if (id === "latest") reason = "Aktuellster Spiegel";
            else if (id.startsWith("daily-")) reason = "Tagesstand";
            else if (id.startsWith("recent-")) reason = "Letzte Änderung";
            else reason = "Sicherung";
          }
          return {
            id,
            savedAt: snapshot.savedAt,
            reason,
            counts: snapshot.counts || null,
            size: String(snapshot.raw).length,
          };
        })
        .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))
        .slice(0, 20);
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

  async function clearAll(state, emptyState) {
    if (status.conflict) {
      return {
        ok: false,
        error: "stale-window",
        message: "Dieses Fenster ist nicht mehr aktuell. Bitte zuerst neu laden.",
      };
    }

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
    const backupSucceeded = Boolean(backup && backup.ok);

    if (!preserved && !backupSucceeded) {
      return {
        ok: false,
        error: "no-pre-reset-backup",
        message:
          "Es konnte keine Sicherung des alten Standes angelegt werden. Die Daten wurden nicht gelöscht.",
        preserved,
        preservedError,
        backup,
      };
    }

    let localCleared = true;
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

      const corruptPrefixes = [
        config.storageKey + "_corrupt_",
        ...config.legacyKeys.map((key) => key + "_corrupt_"),
      ];
      Object.keys(localStorage).forEach((key) => {
        if (corruptPrefixes.some((prefix) => key.startsWith(prefix))) {
          localStorage.removeItem(key);
        }
      });
    } catch (error) {
      localCleared = false;
    }

    if (!localCleared) {
      return {
        ok: false,
        error: "local-clear-failed",
        message: "Der lokale Speicher konnte nicht geleert werden. Die Daten wurden nicht zurückgesetzt.",
        preserved,
        preservedError,
        backup,
      };
    }

    try {
      const snapshots = await idbGetAll("snapshots");
      const keepPrefixes = ["pre-reset-", "pre-import-", "pre-restore-"];
      await Promise.all(
        snapshots
          .filter((snapshot) => !keepPrefixes.some((prefix) => String(snapshot.id).startsWith(prefix)))
          .map((snapshot) => idbDelete("snapshots", snapshot.id))
      );
      await idbClear("corrupt");
    } catch (error) {
      // The external backup remains the durable safety net.
    }

    status.revision += 1;
    const savedAt = nowIso();
    const empty = isPlainObject(emptyState)
      ? emptyState
      : {
          settings: {},
          entries: [],
          events: [],
          absences: {},
          dayOverrides: {},
          archives: {},
          supervisorNotes: "",
        };
    let emptySaved = false;
    try {
      const raw = JSON.stringify({
        ...empty,
        __meta: {
          revision: status.revision,
          savedAt,
          writerId,
          reason: "reset",
        },
      });
      localStorage.setItem(config.storageKey, raw);
      localStorage.setItem(
        metaKey(),
        JSON.stringify({
          revision: status.revision,
          savedAt,
          writerId,
          reason: "reset",
        })
      );
      emptySaved = true;
      status.local = { ok: true, savedAt, error: null, bytes: raw.length };
      status.source = "local";
    } catch (error) {
      status.local = {
        ok: false,
        savedAt: status.local.savedAt,
        error: error.message || String(error),
        bytes: 0,
      };
    }
    status.mirror = { ok: true, savedAt: null, error: null };
    status.conflict = null;
    status.recovery = null;
    updateStatusMeta();
    emitStatus();
    return {
      ok: true,
      preserved,
      preservedError,
      backup,
      emptySaved,
      revision: status.revision,
    };
  }

  function scheduleBackup(state, reason) {
    if (!status.backup.configured) {
      return Promise.resolve({ ok: false, skipped: true });
    }
    if (status.conflict) {
      return Promise.resolve({ ok: false, skipped: true, error: "stale-window" });
    }

    let snapshot;
    try {
      snapshot = JSON.parse(JSON.stringify(state));
    } catch (error) {
      return Promise.resolve({ ok: false, error: error.message });
    }

    const reasonText = String(reason || "edit");
    if (IMMEDIATE_BACKUP_REASONS.has(reasonText) || reasonText.startsWith("pre-")) {
      clearTimeout(backupTimer);
      backupTimer = null;
      pendingBackup = null;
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
    compareExternalLatest,
    restoreBackup,
    buildBackupFile,
    parseBackupText,
    validateBackupText,
    preserveSnapshot,
    listLocalSnapshots,
    restoreLocalSnapshot,
    clearAll,
    noteExternalChange,
    _config: config,
    _status: status,
  };

  refreshEnvironment();
})();
