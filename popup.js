const STORAGE_KEYS = {
  WEB_APP_URL: "webAppUrl",
  EXTENSION_SECRET: "extensionSecret",
  CAPTURE_STATE: "captureState"
};

const els = {
  toggleSettingsBtn: document.getElementById("toggleSettingsBtn"),
  settingsStatusDot: document.getElementById("settingsStatusDot"),
  settingsPanel: document.getElementById("settingsPanel"),
  settingsForm: document.getElementById("settingsForm"),
  webAppUrlInput: document.getElementById("webAppUrlInput"),
  extensionSecretInput: document.getElementById("extensionSecretInput"),
  toggleSecretVisibilityBtn: document.getElementById("toggleSecretVisibilityBtn"),
  settingsFeedback: document.getElementById("settingsFeedback"),

  activeTabUrl: document.getElementById("activeTabUrl"),
  selectionBadge: document.getElementById("selectionBadge"),
  captureAnalyzeBtn: document.getElementById("captureAnalyzeBtn"),
  captureSpinner: document.getElementById("captureSpinner"),
  captureBtnLabel: document.getElementById("captureBtnLabel"),

  errorBanner: document.getElementById("errorBanner"),
  errorMessage: document.getElementById("errorMessage"),
  dismissErrorBtn: document.getElementById("dismissErrorBtn"),

  analyzingState: document.getElementById("analyzingState"),
  previewSection: document.getElementById("previewSection"),
  recommendationBadge: document.getElementById("recommendationBadge"),
  matchScoreValue: document.getElementById("matchScoreValue"),
  matchScoreBar: document.getElementById("matchScoreBar"),
  reasoningText: document.getElementById("reasoningText"),
  screenshotDetails: document.getElementById("screenshotDetails"),
  screenshotThumb: document.getElementById("screenshotThumb"),
  capturedSelectionMeta: document.getElementById("capturedSelectionMeta"),

  recordForm: document.getElementById("recordForm"),
  companyInput: document.getElementById("companyInput"),
  roleInput: document.getElementById("roleInput"),
  locationInput: document.getElementById("locationInput"),
  workModeInput: document.getElementById("workModeInput"),
  contactEmailInput: document.getElementById("contactEmailInput"),
  priorityInput: document.getElementById("priorityInput"),

  duplicateWarningBox: document.getElementById("duplicateWarningBox"),
  duplicateWarningText: document.getElementById("duplicateWarningText"),
  saveAnywayBtn: document.getElementById("saveAnywayBtn"),
  discardPreviewBtn: document.getElementById("discardPreviewBtn"),
  saveToBoardBtn: document.getElementById("saveToBoardBtn"),
  saveSpinner: document.getElementById("saveSpinner"),
  saveBtnLabel: document.getElementById("saveBtnLabel"),

  savedState: document.getElementById("savedState"),
  savedSummary: document.getElementById("savedSummary"),
  captureAnotherBtn: document.getElementById("captureAnotherBtn")
};

const RESTRICTED_URL_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "edge://",
  "about:",
  "view-source:",
  "devtools://",
  "https://chromewebstore.google.com"
];

function isCapturableUrl(url) {
  if (!url || typeof url !== "string") return false;
  const normalized = url.trim().toLowerCase();
  if (RESTRICTED_URL_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

let currentPreviewData = null;
let currentSelectedText = "";
let currentTabInfo = null;
let isSaving = false;

function showError(message) {
  els.errorMessage.textContent = message;
  els.errorBanner.classList.remove("hidden");
}

function hideError() {
  els.errorBanner.classList.add("hidden");
  els.errorMessage.textContent = "";
}

function setSettingsExpanded(expanded) {
  els.settingsPanel.classList.toggle("hidden", !expanded);
  els.toggleSettingsBtn.setAttribute("aria-expanded", String(expanded));
}

function updateSettingsDot(webAppUrl, extensionSecret) {
  const configured = Boolean(webAppUrl && extensionSecret);
  els.settingsStatusDot.classList.toggle("configured", configured);
}

function setCaptureBusy(busy) {
  els.captureAnalyzeBtn.disabled = busy;
  els.captureSpinner.classList.toggle("hidden", !busy);
  els.captureBtnLabel.textContent = busy ? "Analyzing…" : "Capture & Analyze Tab";
}

function setSaveBusy(busy) {
  isSaving = busy;
  els.saveToBoardBtn.disabled = busy;
  els.saveAnywayBtn.disabled = busy;
  els.saveSpinner.classList.toggle("hidden", !busy);
  els.saveBtnLabel.textContent = busy ? "Saving…" : "Save to Kanban Board";
}

function formatScore(rawScore) {
  if (rawScore === null || rawScore === undefined || rawScore === "") {
    return { label: "—", pct: 0 };
  }
  if (typeof rawScore === "number" && !Number.isNaN(rawScore)) {
    const normalized = rawScore > 0 && rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore);
    const pct = Math.max(0, Math.min(100, normalized));
    return { label: `${pct} / 100`, pct };
  }
  const str = String(rawScore).trim();
  const numericMatch = str.match(/\d+(\.\d+)?/);
  const pct = numericMatch ? Math.max(0, Math.min(100, Math.round(Number(numericMatch[0])))) : 0;
  return { label: str, pct };
}

function applyRecommendationStyle(recommendation) {
  const rec = String(recommendation || "REVIEW").trim().toUpperCase();
  els.recommendationBadge.textContent = rec;
  els.recommendationBadge.classList.remove("rec-apply", "rec-review", "rec-skip");

  if (rec === "APPLY") {
    els.recommendationBadge.classList.add("rec-apply");
    els.matchScoreBar.style.backgroundColor = "#16a34a";
  } else if (rec === "SKIP") {
    els.recommendationBadge.classList.add("rec-skip");
    els.matchScoreBar.style.backgroundColor = "#dc2626";
  } else {
    els.recommendationBadge.classList.add("rec-review");
    els.matchScoreBar.style.backgroundColor = "#1e40af";
  }
}

function renderPreview(state) {
  const data = state.previewData || {};
  currentPreviewData = data;

  const analysis = data.analysis || {};
  const proposed = data.proposedRecord || {};

  applyRecommendationStyle(analysis.recommendation);
  const score = formatScore(analysis.matchScore);
  els.matchScoreValue.textContent = score.label;
  els.matchScoreBar.style.width = `${score.pct}%`;
  els.reasoningText.textContent = analysis.reasoning || "No reasoning provided by endpoint.";

  els.companyInput.value = proposed.company ?? "";
  els.roleInput.value = proposed.role ?? "";
  els.locationInput.value = proposed.location ?? "";
  els.workModeInput.value = proposed.workMode ?? "";
  els.contactEmailInput.value = proposed.contactEmail ?? "";
  els.priorityInput.value = proposed.priority ?? "";

  if (state.screenshotDataUrl) {
    els.screenshotThumb.src = state.screenshotDataUrl;
    const selLen = (state.selectedText || "").length;
    const rawLen = state.rawTextLength || 0;
    if (selLen > 0) {
      els.capturedSelectionMeta.textContent = `Highlighted text included (${selLen} characters)`;
    } else if (rawLen > 0) {
      els.capturedSelectionMeta.textContent = `Extracted page text (${rawLen} characters)`;
    } else {
      els.capturedSelectionMeta.textContent = "Analyzed from screenshot & URL";
    }
    els.screenshotDetails.classList.remove("hidden");
  } else {
    els.screenshotDetails.classList.add("hidden");
  }

  els.duplicateWarningBox.classList.add("hidden");
  els.analyzingState.classList.add("hidden");
  els.savedState.classList.add("hidden");
  els.previewSection.classList.remove("hidden");
}

function renderCaptureState(state) {
  if (!state || !state.status || state.status === "pending_capture") {
    setCaptureBusy(false);
    els.analyzingState.classList.add("hidden");
    els.previewSection.classList.add("hidden");
    els.savedState.classList.add("hidden");
    return;
  }

  if (state.status === "analyzing") {
    hideError();
    setCaptureBusy(true);
    els.previewSection.classList.add("hidden");
    els.savedState.classList.add("hidden");
    els.analyzingState.classList.remove("hidden");
    return;
  }

  setCaptureBusy(false);

  if (state.status === "error") {
    els.analyzingState.classList.add("hidden");
    els.previewSection.classList.add("hidden");
    els.savedState.classList.add("hidden");
    showError(state.error || "Failed to analyze active tab.");
    return;
  }

  if (state.status === "preview") {
    hideError();
    renderPreview(state);
    return;
  }

  if (state.status === "saved") {
    hideError();
    els.analyzingState.classList.add("hidden");
    els.previewSection.classList.add("hidden");
    const rec = state.savedRecord || {};
    const summaryParts = [rec.role, rec.company].filter(Boolean);
    els.savedSummary.textContent = summaryParts.length > 0
      ? `${summaryParts.join(" at ")} has been added to your Kanban board.`
      : "The job record has been added to your Kanban board.";
    els.savedState.classList.remove("hidden");
  }
}

function buildUpdatedRecord() {
  const baseRecord = currentPreviewData?.proposedRecord || {};
  return {
    ...baseRecord,
    company: els.companyInput.value.trim(),
    role: els.roleInput.value.trim(),
    location: els.locationInput.value.trim(),
    workMode: els.workModeInput.value.trim(),
    contactEmail: els.contactEmailInput.value.trim(),
    priority: els.priorityInput.value.trim()
  };
}

async function saveRecord({ allowDuplicate }) {
  if (isSaving) return;
  hideError();
  setSaveBusy(true);

  try {
    const updatedRecord = buildUpdatedRecord();
    const response = await chrome.runtime.sendMessage({
      type: "SAVE_TO_BOARD",
      record: updatedRecord,
      allowDuplicate
    });

    if (!response || !response.ok) {
      showError(response?.error || "Failed to save record to Kanban board.");
      return;
    }

    if (response.requiresDuplicateOverride) {
      const dupMsg = response.data?.message || response.data?.error ||
        "This job appears to already exist on your Kanban board. Click Save Anyway to add it.";
      els.duplicateWarningText.textContent = dupMsg;
      els.duplicateWarningBox.classList.remove("hidden");
      return;
    }

    els.duplicateWarningBox.classList.add("hidden");
  } catch (err) {
    showError(err?.message || "Failed to communicate with extension background service.");
  } finally {
    setSaveBusy(false);
  }
}

async function triggerCaptureAndAnalyze(selectedTextOverride) {
  hideError();

  if (currentTabInfo && !isCapturableUrl(currentTabInfo.url)) {
    showError(
      `Cannot capture this page (${currentTabInfo.url || "restricted page"}). Only standard http:// and https:// pages are supported.`
    );
    return;
  }

  setCaptureBusy(true);

  try {
    const response = await chrome.runtime.sendMessage({
      type: "CAPTURE_AND_PREVIEW",
      selectedText: typeof selectedTextOverride === "string" ? selectedTextOverride : currentSelectedText
    });

    if (!response || !response.ok) {
      setCaptureBusy(false);
      showError(response?.error || "Failed to capture and analyze tab.");
    }
  } catch (err) {
    setCaptureBusy(false);
    showError(err?.message || "Failed to reach extension service worker.");
  }
}

async function loadTabContext() {
  try {
    const ctx = await chrome.runtime.sendMessage({ type: "GET_TAB_CONTEXT" });
    if (ctx?.ok && ctx.tab) {
      currentTabInfo = ctx.tab;
      els.activeTabUrl.textContent = ctx.tab.url || ctx.tab.title || "Current tab";
      els.activeTabUrl.title = ctx.tab.url || "";
      currentSelectedText = ctx.selectedText || "";
      els.selectionBadge.classList.toggle("hidden", !currentSelectedText);
      return ctx;
    } else {
      currentTabInfo = null;
      els.activeTabUrl.textContent = "Unavailable";
    }
  } catch {
    currentTabInfo = null;
    els.activeTabUrl.textContent = "Unavailable";
  }
  return null;
}

async function init() {
  chrome.runtime.sendMessage({ type: "CLEAR_BADGE" }).catch(() => { });

  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.WEB_APP_URL,
    STORAGE_KEYS.EXTENSION_SECRET,
    STORAGE_KEYS.CAPTURE_STATE
  ]);

  const webAppUrl = (stored[STORAGE_KEYS.WEB_APP_URL] || "").trim();
  const extensionSecret = (stored[STORAGE_KEYS.EXTENSION_SECRET] || "").trim();

  els.webAppUrlInput.value = webAppUrl;
  els.extensionSecretInput.value = extensionSecret;
  updateSettingsDot(webAppUrl, extensionSecret);

  if (!webAppUrl || !extensionSecret) {
    setSettingsExpanded(true);
  }

  const tabCtx = await loadTabContext();
  const captureState = stored[STORAGE_KEYS.CAPTURE_STATE];

  if (captureState?.status === "pending_capture") {
    const isFresh = Date.now() - (captureState.updatedAt || 0) < 120000;
    const matchesTab = tabCtx?.tab && (
      (captureState.tabId && tabCtx.tab.id === captureState.tabId) ||
      (captureState.jobUrl && tabCtx.tab.url === captureState.jobUrl)
    );

    if (isFresh && matchesTab && webAppUrl && extensionSecret) {
      if (captureState.selectedText) {
        currentSelectedText = captureState.selectedText;
        els.selectionBadge.classList.remove("hidden");
      }
      await triggerCaptureAndAnalyze(captureState.selectedText || currentSelectedText);
      return;
    }
    await chrome.runtime.sendMessage({ type: "CLEAR_CAPTURE_STATE" });
    renderCaptureState(null);
    return;
  }

  renderCaptureState(captureState);
}

els.toggleSettingsBtn.addEventListener("click", () => {
  const currentlyHidden = els.settingsPanel.classList.contains("hidden");
  setSettingsExpanded(currentlyHidden);
});

els.toggleSecretVisibilityBtn.addEventListener("click", () => {
  const isPassword = els.extensionSecretInput.type === "password";
  els.extensionSecretInput.type = isPassword ? "text" : "password";
  els.toggleSecretVisibilityBtn.textContent = isPassword ? "Hide" : "Show";
});

els.settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const webAppUrl = els.webAppUrlInput.value.trim();
  const extensionSecret = els.extensionSecretInput.value.trim();

  els.settingsFeedback.classList.remove("error");

  if (!webAppUrl || !extensionSecret) {
    els.settingsFeedback.textContent = "Both fields are required.";
    els.settingsFeedback.classList.add("error");
    return;
  }

  try {
    const parsed = new URL(webAppUrl);
    if (parsed.protocol !== "https:") {
      throw new Error("URL must use https://");
    }
  } catch {
    els.settingsFeedback.textContent = "Enter a valid https:// Apps Script URL.";
    els.settingsFeedback.classList.add("error");
    return;
  }

  await chrome.storage.local.set({
    [STORAGE_KEYS.WEB_APP_URL]: webAppUrl,
    [STORAGE_KEYS.EXTENSION_SECRET]: extensionSecret
  });

  updateSettingsDot(webAppUrl, extensionSecret);
  els.settingsFeedback.textContent = "Settings saved.";
  window.setTimeout(() => {
    els.settingsFeedback.textContent = "";
    setSettingsExpanded(false);
  }, 750);
});

els.captureAnalyzeBtn.addEventListener("click", async () => {
  await triggerCaptureAndAnalyze();
});

els.recordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  await saveRecord({ allowDuplicate: false });
});

els.saveAnywayBtn.addEventListener("click", async () => {
  await saveRecord({ allowDuplicate: true });
});

els.discardPreviewBtn.addEventListener("click", async () => {
  hideError();
  currentPreviewData = null;
  await chrome.runtime.sendMessage({ type: "CLEAR_CAPTURE_STATE" });
});

els.captureAnotherBtn.addEventListener("click", async () => {
  hideError();
  currentPreviewData = null;
  await chrome.runtime.sendMessage({ type: "CLEAR_CAPTURE_STATE" });
});

els.dismissErrorBtn.addEventListener("click", async () => {
  hideError();
  const stored = await chrome.storage.local.get(STORAGE_KEYS.CAPTURE_STATE);
  if (stored[STORAGE_KEYS.CAPTURE_STATE]?.status === "error") {
    await chrome.runtime.sendMessage({ type: "CLEAR_CAPTURE_STATE" });
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes[STORAGE_KEYS.CAPTURE_STATE]) {
    renderCaptureState(changes[STORAGE_KEYS.CAPTURE_STATE].newValue);
  }
  if (changes[STORAGE_KEYS.WEB_APP_URL] || changes[STORAGE_KEYS.EXTENSION_SECRET]) {
    chrome.storage.local
      .get([STORAGE_KEYS.WEB_APP_URL, STORAGE_KEYS.EXTENSION_SECRET])
      .then((data) => updateSettingsDot(data.webAppUrl, data.extensionSecret));
  }
});

document.addEventListener("DOMContentLoaded", init);
