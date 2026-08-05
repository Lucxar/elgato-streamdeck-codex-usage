// Property Inspector for the Codex Usage tracker action.
// Vanilla JavaScript; runs as-is inside the Stream Deck Property Inspector.

"use strict";

(() => {
  const HELP_URL = "https://github.com/Lucxar/elgato-streamdeck-codex-usage#readme";
  const CODEX_URL = "https://developers.openai.com/codex/cli/";

  let websocket = null;
  let uuid = null;
  let actionInfo = null;

  const els = {
    dot: document.getElementById("dot"),
    statusMsg: document.getElementById("status-msg"),
    statusMeta: document.getElementById("status-meta"),
    refreshBtn: document.getElementById("refresh-btn"),
    helpLink: document.getElementById("help-link"),
    codexLink: document.getElementById("codex-link"),
  };

  window.connectElgatoStreamDeckSocket = (port, propertyInspectorUUID, registerEvent, info, actionInfoString) => {
    uuid = propertyInspectorUUID;
    try { actionInfo = JSON.parse(actionInfoString); } catch { actionInfo = null; }

    websocket = new WebSocket(`ws://127.0.0.1:${port}`);
    websocket.onopen = () => {
      websocket.send(JSON.stringify({ event: registerEvent, uuid }));
      sendToPlugin({ type: "getStatus" });
    };
    websocket.onmessage = (message) => {
      let data;
      try { data = JSON.parse(message.data); } catch { return; }
      if (data.event === "sendToPropertyInspector" && data.payload) {
        applyStatus(data.payload);
      }
    };
    websocket.onclose = () => applyStatus({ kind: "error", message: "Disconnected from Stream Deck" });
  };

  els.refreshBtn.addEventListener("click", () => {
    els.refreshBtn.disabled = true;
    applyStatus({ kind: "loading", message: "Refreshing…" });
    sendToPlugin({ type: "refresh" });
  });

  els.helpLink.addEventListener("click", (event) => {
    event.preventDefault();
    openUrl(HELP_URL);
  });
  els.codexLink.addEventListener("click", (event) => {
    event.preventDefault();
    openUrl(CODEX_URL);
  });

  function sendToPlugin(payload) {
    if (!websocket || websocket.readyState !== WebSocket.OPEN || !actionInfo) return;
    websocket.send(JSON.stringify({
      event: "sendToPlugin",
      context: uuid,
      action: actionInfo.action,
      payload,
    }));
  }

  function openUrl(url) {
    if (!websocket || websocket.readyState !== WebSocket.OPEN) return;
    websocket.send(JSON.stringify({ event: "openUrl", payload: { url } }));
  }

  function applyStatus(status) {
    const dotClass = {
      ok: "ok",
      loading: "loading",
      "rate-limited": "warn",
      "not-found": "err",
      "signed-out": "warn",
      unsupported: "warn",
      error: "err",
    }[status.kind] ?? "loading";

    els.dot.className = `dot ${dotClass}`;
    els.statusMsg.textContent = status.message ?? "—";
    els.refreshBtn.disabled = status.kind === "loading";

    const meta = [];
    const lastSuccessAt = status.lastFetchAt ?? status.lastUpdatedAt;
    if (lastSuccessAt) {
      meta.push(`Last success: ${new Date(lastSuccessAt).toLocaleTimeString()}`);
    }
    if (
      status.lastAttemptAt &&
      (!lastSuccessAt || status.lastAttemptAt - lastSuccessAt > 1_000)
    ) {
      meta.push(`Last attempt: ${new Date(status.lastAttemptAt).toLocaleTimeString()}`);
    }
    if (status.consecutiveFailures > 0) {
      meta.push(`Failed attempts: ${status.consecutiveFailures}`);
    }
    if (status.appServerStarts > 0) {
      meta.push(`Helper sessions: ${status.appServerStarts}`);
    }
    els.statusMeta.textContent = meta.join(" · ");
  }
})();
