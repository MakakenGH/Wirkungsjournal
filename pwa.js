(function () {
  "use strict";

  const state = {
    deferredPrompt: null,
    registration: null,
    waitingWorker: null,
    updateListeners: [],
    updateRequested: false,
    reloading: false,
  };

  function emit(name, detail) {
    window.dispatchEvent(new CustomEvent(name, { detail: detail || null }));
  }

  function isStandalone() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function canInstall() {
    return Boolean(state.deferredPrompt) && !isStandalone();
  }

  async function promptInstall() {
    if (!state.deferredPrompt) return false;
    const prompt = state.deferredPrompt;
    state.deferredPrompt = null;
    prompt.prompt();
    const choice = await prompt.userChoice;
    emit("pwa-install-state");
    return choice && choice.outcome === "accepted";
  }

  function notifyUpdate() {
    emit("pwa-update-available");
    state.updateListeners.slice().forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.warn("PWA update listener failed", error);
      }
    });
  }

  function onUpdateAvailable(callback) {
    if (typeof callback !== "function") return;
    state.updateListeners.push(callback);
    if (state.waitingWorker) callback();
  }

  function applyUpdate() {
    const worker =
      state.waitingWorker ||
      (state.registration && state.registration.waiting) ||
      null;
    if (!worker) return;
    state.updateRequested = true;
    worker.postMessage({ type: "SKIP_WAITING" });
  }

  async function checkForUpdates() {
    if (!state.registration) return false;
    try {
      await state.registration.update();
      return true;
    } catch (error) {
      console.warn("Update-Prüfung fehlgeschlagen:", error);
      return false;
    }
  }

  async function register() {
    if (!("serviceWorker" in navigator)) return null;
    if (!/^https?:$/.test(window.location.protocol)) return null;

    try {
      const registration = await navigator.serviceWorker.register("./sw.js", {
        scope: "./",
        updateViaCache: "none",
      });
      state.registration = registration;

      if (registration.waiting && navigator.serviceWorker.controller) {
        state.waitingWorker = registration.waiting;
        notifyUpdate();
      }

      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (
            worker.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            state.waitingWorker = worker;
            notifyUpdate();
          }
        });
      });

      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!state.updateRequested || state.reloading) return;
        state.reloading = true;
        window.location.reload();
      });

      return registration;
    } catch (error) {
      console.warn("Service Worker konnte nicht registriert werden:", error);
      return null;
    }
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredPrompt = event;
    emit("pwa-install-state");
  });

  window.addEventListener("appinstalled", () => {
    state.deferredPrompt = null;
    emit("pwa-install-state");
  });

  window.Pwa = {
    register,
    isStandalone,
    canInstall,
    promptInstall,
    onUpdateAvailable,
    applyUpdate,
    checkForUpdates,
  };

  window.addEventListener("DOMContentLoaded", () => {
    register();
  });
})();
