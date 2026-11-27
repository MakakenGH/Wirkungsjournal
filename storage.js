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
    lastLoad: null,
  };

  const listeners = [];
  let dbPromise = null;
  let mirrorQueue = Promise.resolve();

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
      status.revision += 1;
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
    // Even when localStorage fails, the mirror and (later) the external
    // backup still receive the current state.
    queueMirror(json, reason);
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
    emitStatus();
  }

  function updateStatusMeta() {
    status.updatedAt = nowIso();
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
    _config: config,
    _status: status,
  };

  refreshEnvironment();
})();
