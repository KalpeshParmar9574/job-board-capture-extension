const STORAGE_KEYS = {
  WEB_APP_URL: "webAppUrl",
  EXTENSION_SECRET: "extensionSecret",
  CAPTURE_STATE: "captureState"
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

    function getSourceFromUrl(url) {
      try {
        return new URL(url).hostname.replace(/^www\./, "").toLowerCase() || "web";
      } catch {
        return "web";
      }
    }

    /**
     * Self-contained 3-tier extractor injected via chrome.scripting.executeScript.
     * Must not reference variables outside its own function scope.
     */
    async function extractPageJobData() {
      const MAX_TEXT_LENGTH = 12000;
      const hostname = (window.location.hostname || "").toLowerCase();
      const pathname = (window.location.pathname || "").toLowerCase();
      const source = hostname.replace(/^www\./, "") || "web";
      const title = (document.title || "").trim();
      const capturedAt = new Date().toISOString();

      let extractedUrl = window.location.href;
      let rawText = "";

      const cleanText = (el) => {
        if (!el || typeof el.innerText !== "string") return "";
        return el.innerText.replace(/\n{3,}/g, "\n\n").trim();
      };

      const truncateText = (text) => {
        const trimmed = (text || "").trim();
        if (trimmed.length <= MAX_TEXT_LENGTH) return trimmed;
        return `${trimmed.slice(0, MAX_TEXT_LENGTH).trim()}\n...[truncated]`;
      };

      const selection = window.getSelection();
      const selectedText = selection ? selection.toString().trim() : "";

      // Tier 1: LinkedIn Adapter
      if (hostname.includes("linkedin.com")) {
        const jobDetailEl =
          document.querySelector(".jobs-search__job-details--container") ||
          document.querySelector(".job-view-layout");
        const jobDetailText = cleanText(jobDetailEl);

        if (jobDetailText.length > 0) {
          rawText = jobDetailText;
        } else if (pathname.includes("/feed") || document.querySelector(".feed-shared-update-v2")) {
          const rawPosts = Array.from(
            document.querySelectorAll(
              '.feed-shared-update-v2, [data-urn^="urn:li:activity:"], [data-id^="urn:li:activity:"]'
            )
          );
          const posts = rawPosts.filter(
            (el) => !el.parentElement || !el.parentElement.closest(".feed-shared-update-v2")
          );

          let targetPost = null;
          const hovered = document.querySelector(".feed-shared-update-v2:hover");
          if (hovered && hovered.getBoundingClientRect().height > 40) {
            targetPost = hovered;
          } else if (document.activeElement) {
            const focused = document.activeElement.closest(
              '.feed-shared-update-v2, [data-urn^="urn:li:activity:"], [data-id^="urn:li:activity:"]'
            );
            if (focused && focused.getBoundingClientRect().height > 40) {
              targetPost = focused;
            }
          }

          if (!targetPost && posts.length > 0) {
            const vh = window.innerHeight || 800;
            const focusY = vh * 0.38;
            let bestScore = -Infinity;

            for (const post of posts) {
              const rect = post.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 40) continue;

              const visibleTop = Math.max(0, rect.top);
              const visibleBottom = Math.min(vh, rect.bottom);
              const visibleHeight = Math.max(0, visibleBottom - visibleTop);
              if (visibleHeight <= 0) continue;

              const postCenterY = (visibleTop + visibleBottom) / 2;
              const distPenalty = Math.abs(postCenterY - focusY) * 0.35;
              const score = visibleHeight - distPenalty;

              if (score > bestScore) {
                bestScore = score;
                targetPost = post;
              }
            }
          }

          if (targetPost) {
            const expandButtons = targetPost.querySelectorAll(
              ".feed-shared-inline-show-more-text__see-more-less-toggle, .update-components-text__see-more, button.see-more, .feed-shared-update-v2__description button, .update-components-text button"
            );
            let clickedExpand = false;
            for (const btn of expandButtons) {
              if (btn.disabled) continue;
              if (btn.closest(".feed-shared-control-menu, .feed-shared-social-action-bar")) continue;
              const label = (btn.innerText || btn.textContent || "").trim();
              if (/^(…|\.\.\.)?\s*(see\s+)?more$/i.test(label)) {
                btn.click();
                clickedExpand = true;
              }
            }
            if (clickedExpand) {
              await new Promise((resolve) => window.setTimeout(resolve, 140));
            }

            const permalinkEl = targetPost.querySelector(
              'a[href*="/feed/update/"], a[href*="/posts/"], a[href*="/jobs/view/"], a.update-components-actor__sub-description-link'
            );
            if (permalinkEl && permalinkEl.href) {
              extractedUrl = permalinkEl.href;
            } else {
              const urnNode = targetPost.hasAttribute("data-urn")
                ? targetPost
                : targetPost.querySelector("[data-urn]") || targetPost.closest("[data-urn]");
              const urnAttr = urnNode
                ? urnNode.getAttribute("data-urn")
                : targetPost.getAttribute("data-id") || "";
              const urn = (urnAttr || "").trim();
              if (urn && /^urn:li:(activity|share|ugcPost):/i.test(urn)) {
                extractedUrl = `https://www.linkedin.com/feed/update/${urn}/`;
              }
            }

            const actorEl = targetPost.querySelector(".update-components-actor, .feed-shared-actor");
            const descEl = targetPost.querySelector(
              ".feed-shared-update-v2__description, .update-components-text"
            );
            const entityEl = targetPost.querySelector(
              ".update-components-entity, .feed-shared-entity, .feed-shared-article"
            );

            const parts = [cleanText(actorEl), cleanText(descEl), cleanText(entityEl)].filter(Boolean);
            rawText = parts.length > 0 ? parts.join("\n\n") : cleanText(targetPost);
          }
        }
      }

      // Explicit user highlight takes precedence for rawText while retaining extracted permalink
      if (selectedText.length > 0) {
        rawText = selectedText;
      }

      // Tier 2: Semantic Job / Main Containers
      if (!rawText) {
        const specificContainers = Array.from(
          document.querySelectorAll(".job-description, #job-details, .posting-page")
        );
        const generalContainers = Array.from(
          document.querySelectorAll('main, article, [role="main"]')
        );

        const pickLongestOverThreshold = (elements, minLen) => {
          let best = "";
          for (const el of elements) {
            const text = cleanText(el);
            if (text.length > minLen && text.length > best.length) {
              best = text;
            }
          }
          return best;
        };

        rawText =
          pickLongestOverThreshold(specificContainers, 250) ||
          pickLongestOverThreshold(generalContainers, 250);
      }

      // Tier 3: Universal Fallback
      if (!rawText && document.body) {
        rawText = cleanText(document.body);
      }

      return {
        url: extractedUrl,
        title,
        source,
        rawText: truncateText(rawText),
        hasSelection: selectedText.length > 0,
        capturedAt
      };
    }

    async function getSettings() {
      const data = await chrome.storage.local.get([
        STORAGE_KEYS.WEB_APP_URL,
        STORAGE_KEYS.EXTENSION_SECRET
      ]);
      return {
        webAppUrl: (data[STORAGE_KEYS.WEB_APP_URL] || "").trim(),
        extensionSecret: (data[STORAGE_KEYS.EXTENSION_SECRET] || "").trim()
      };
    }

    async function setCaptureState(state) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.CAPTURE_STATE]: {
          ...state,
          updatedAt: Date.now()
        }
      });
    }

    async function setBadge(text, color) {
      try {
        await chrome.action.setBadgeText({ text });
        if (text && color) {
          await chrome.action.setBadgeBackgroundColor({ color });
        }
      } catch {
        // Ignore badge errors if action API is unavailable.
      }
    }

    async function getActiveTab() {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (tabs && tabs.length > 0) return tabs[0];
      const fallbackTabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return fallbackTabs && fallbackTabs.length > 0 ? fallbackTabs[0] : null;
    }

    async function extractSelectedTextFromTab(tabId) {
      if (!tabId) return "";
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => {
            const selection = window.getSelection();
            return selection ? selection.toString().trim() : "";
          }
        });
        if (Array.isArray(results) && results[0] && typeof results[0].result === "string") {
          return results[0].result;
        }
      } catch {
        // Ignore selection probe errors on popup open.
      }
      return "";
    }

    function stripPngDataUrlPrefix(dataUrl) {
      if (!dataUrl || typeof dataUrl !== "string") return "";
      return dataUrl.replace(/^data:image\/png;base64,/, "");
    }

    /**
     * Posts JSON to Google Apps Script Web App using text/plain to avoid CORS preflight
     * while preserving the JSON string in e.postData.contents and following 302 redirects.
     */
    async function postToAppsScript(webAppUrl, payload) {
      let response;
      try {
        response = await fetch(webAppUrl, {
          method: "POST",
          redirect: "follow",
          headers: {
            "Content-Type": "text/plain;charset=utf-8"
          },
          body: JSON.stringify(payload)
        });
      } catch (err) {
        throw new Error(`Network request failed while calling Apps Script: ${err?.message || String(err)}`);
      }

      const rawText = await response.text();
      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      const trimmedRaw = rawText.trim();
      const looksLikeHtml =
        contentType.includes("text/html") ||
        /^\s*(<!doctype\s+html|<html\b)/i.test(trimmedRaw);

      let data;
      try {
        data = trimmedRaw ? JSON.parse(trimmedRaw) : {};
      } catch {
        if (looksLikeHtml) {
          const titleMatch = trimmedRaw.match(/<title[^>]*>([^<]+)<\/title>/i);
          const htmlTitle = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "";
          throw new Error(
            `Apps Script returned HTML instead of JSON (HTTP ${response.status}${htmlTitle ? ` — "${htmlTitle}"` : ""
            }). Verify your Web App URL ends in /exec and deployment access is set to "Anyone".`
          );
        }
        const snippet = trimmedRaw.slice(0, 180).replace(/\s+/g, " ").trim();
        throw new Error(
          `Apps Script returned non-JSON response (HTTP ${response.status})${snippet ? `: ${snippet}` : ""}`
        );
      }

      if (!response.ok) {
        throw new Error(data?.error || data?.message || `Apps Script returned HTTP ${response.status}`);
      }

      if (data && (data.ok === false || data.success === false) && !data.requiresDuplicateOverride) {
        throw new Error(data.error || data.message || "Apps Script rejected the request.");
      }

      if (data && data.error && !data.analysis && !data.proposedRecord && !data.requiresDuplicateOverride) {
        throw new Error(data.error);
      }

      return data;
    }

      async function runCaptureAndPreview({
        tab,
        windowId = null,
        preCapturedSelection = null,
        preExtractedData = null,
        jobUrlOverride = null
      }) {
        const { webAppUrl, extensionSecret } = await getSettings();
        if (!webAppUrl || !extensionSecret) {
          const message = "Missing Web App URL or Extension Secret. Configure both in Settings first.";
          await setCaptureState({ status: "error", error: message });
          throw new Error(message);
        }

        const targetTab = tab || (await getActiveTab());
        if (!targetTab) {
          const message = "No active browser tab found.";
          await setCaptureState({ status: "error", error: message });
          throw new Error(message);
        }

        const jobUrl = jobUrlOverride || targetTab.url || "";
        if (!isCapturableUrl(jobUrl)) {
          const message = `Cannot capture this page (${jobUrl || "restricted page"}). Only standard http:// and https:// pages are supported.`;
          await setCaptureState({ status: "error", error: message });
          throw new Error(message);
        }

        let extraction = null;
        if (preExtractedData && typeof preExtractedData === "object") {
          extraction = preExtractedData;
        } else if (targetTab.id) {
          try {
            const results = await chrome.scripting.executeScript({
              target: { tabId: targetTab.id },
              func: extractPageJobData
            });
            if (!Array.isArray(results) || !results[0] || !results[0].result) {
              throw new Error("Extractor returned an empty result.");
            }
            extraction = results[0].result;
          } catch (err) {
            const message = `Page extraction failed (chrome.scripting.executeScript): ${err?.message || String(err)}`;
            await setCaptureState({ status: "error", error: message, jobUrl });
            await setBadge("!", "#991B1B");
            throw new Error(message);
          }
        }

        const targetWindowId = windowId ?? targetTab.windowId ?? null;
        let dataUrl;
        try {
          dataUrl = await chrome.tabs.captureVisibleTab(targetWindowId, { format: "png" });
        } catch (err) {
          const message = `Screenshot capture failed: ${err?.message || String(err)}`;
          await setCaptureState({ status: "error", error: message, jobUrl });
          await setBadge("!", "#991B1B");
          throw new Error(message);
        }

        const base64Data = stripPngDataUrlPrefix(dataUrl);
        if (!base64Data) {
          const message = "Captured screenshot was empty.";
          await setCaptureState({ status: "error", error: message, jobUrl });
          throw new Error(message);
        }

        const selectedOverride =
          typeof preCapturedSelection === "string" ? preCapturedSelection.trim() : "";
        const rawText = (selectedOverride || extraction?.rawText || "").trim();
        const extractedUrl = extraction?.url || jobUrl;
        const extractedTitle = extraction?.title || targetTab.title || "";
        const extractedSource = extraction?.source || getSourceFromUrl(extractedUrl);
        const capturedAt = extraction?.capturedAt || new Date().toISOString();
        const hasSelection = Boolean(selectedOverride || extraction?.hasSelection);

        await setCaptureState({
          status: "analyzing",
          jobUrl: extractedUrl,
          tabTitle: extractedTitle,
          selectedText: hasSelection ? rawText : "",
          rawTextLength: rawText.length,
          screenshotDataUrl: dataUrl
        });
        await setBadge("...", "#1E40AF");

        const payload = {
          secret: extensionSecret,
          action: "preview",
          url: extractedUrl,
          title: extractedTitle,
          source: extractedSource,
          rawText,
          capturedAt,
          jobUrl: extractedUrl,
          jobDescription: rawText,
          notes: "Captured via Chrome Extension",
          screenshot: {
            fileName: "tab-capture.png",
            mimeType: "image/png",
            base64Data
          }
        };

        try {
          const previewData = await postToAppsScript(webAppUrl, payload);
          const nextState = {
            status: "preview",
            jobUrl: extractedUrl,
            tabTitle: extractedTitle,
            selectedText: hasSelection ? rawText : "",
            rawTextLength: rawText.length,
            screenshotDataUrl: dataUrl,
            previewData
          };
          await setCaptureState(nextState);
          await setBadge("✓", "#166534");
          return nextState;
        } catch (err) {
          const message = err?.message || "Failed to analyze job posting.";
          await setCaptureState({
            status: "error",
            error: message,
            jobUrl: extractedUrl,
            tabTitle: extractedTitle,
            selectedText: hasSelection ? rawText : "",
            rawTextLength: rawText.length,
            screenshotDataUrl: dataUrl
          });
          await setBadge("!", "#991B1B");
          throw err;
        }
      }

      async function handleContentCapture(message, sender) {
        const tab = sender?.tab || (await getActiveTab());
        const windowId = sender?.tab?.windowId ?? null;
        const extractedData = message.extractedData || null;
        const jobUrl = extractedData?.url || message.jobUrl || tab?.url || "";
        const selectedText = typeof message.selectedText === "string" ? message.selectedText.trim() : "";
        let popupOpened = false;

        try {
          const state = await runCaptureAndPreview({
            tab,
            windowId,
            preCapturedSelection: selectedText,
            preExtractedData: extractedData,
            jobUrlOverride: jobUrl
          });

          if (chrome.action && typeof chrome.action.openPopup === "function") {
            try {
              await chrome.action.openPopup();
              popupOpened = true;
            } catch {
              popupOpened = false;
            }
          }

          return { ok: true, popupOpened, state };
        } catch (err) {
          const msg = err?.message || String(err);
          const isActiveTabError =
            msg.includes("activeTab") ||
            msg.includes("<all_urls>") ||
            msg.includes("permission");

          if (!isActiveTabError) {
            throw err;
          }

          await setCaptureState({
            status: "pending_capture",
            tabId: tab?.id || null,
            jobUrl,
            tabTitle: extractedData?.title || tab?.title || "",
            selectedText
          });
          await setBadge("GO", "#1E40AF");

          if (chrome.action && typeof chrome.action.openPopup === "function") {
            try {
              await chrome.action.openPopup();
              popupOpened = true;
            } catch {
              popupOpened = false;
            }
          }

          return { ok: true, needsActionClick: true, popupOpened };
        }
      }

      async function handlePreviewPostText(message) {
        const { webAppUrl, extensionSecret } = await getSettings();
        if (!webAppUrl || !extensionSecret) {
          throw new Error("Missing Web App URL or Extension Secret. Configure both in Settings first.");
        }

        const jobUrl = message.jobUrl || "";
        const rawText = message.jobDescription || "";
        const payload = {
          secret: extensionSecret,
          action: "preview",
          url: jobUrl,
          title: message.title || "",
          source: message.source || getSourceFromUrl(jobUrl),
          rawText,
          capturedAt: message.capturedAt || new Date().toISOString(),
          jobUrl,
          jobDescription: rawText,
          notes: message.notes || "Checked from LinkedIn post action bar",
          screenshot: null
        };

        const data = await postToAppsScript(webAppUrl, payload);
        return {
          ok: true,
          data,
          analysis: data?.analysis || null,
          proposedRecord: data?.proposedRecord || null
        };
      }

      async function handleSaveApplication(message) {
        const { webAppUrl, extensionSecret } = await getSettings();
        if (!webAppUrl || !extensionSecret) {
          throw new Error("Missing Web App URL or Extension Secret. Configure both in Settings first.");
        }

        const payload = {
          secret: extensionSecret,
          action: "save",
          record: message.record || {},
          allowDuplicate: Boolean(message.allowDuplicate)
        };

        const data = await postToAppsScript(webAppUrl, payload);

        if (data && data.requiresDuplicateOverride) {
          return {
            ok: true,
            success: false,
            requiresDuplicateOverride: true,
            data
          };
        }

        const applicationId =
          data?.applicationId ||
          data?.appId ||
          data?.id ||
          data?.recordId ||
          data?.application?.id ||
          data?.record?.applicationId ||
          data?.record?.id ||
          "";

        return {
          ok: true,
          success: data?.success !== false && data?.ok !== false,
          requiresDuplicateOverride: false,
          applicationId,
          data
        };
      }

      async function handleSaveToBoard(message) {
        const { webAppUrl, extensionSecret } = await getSettings();
        if (!webAppUrl || !extensionSecret) {
          throw new Error("Missing Web App URL or Extension Secret. Configure both in Settings first.");
        }

        const payload = {
          secret: extensionSecret,
          action: "save",
          record: message.record || {},
          allowDuplicate: Boolean(message.allowDuplicate)
        };

        const data = await postToAppsScript(webAppUrl, payload);

        if (data && data.requiresDuplicateOverride) {
          return {
            ok: true,
            requiresDuplicateOverride: true,
            data
          };
        }

        await setCaptureState({
          status: "saved",
          savedRecord: message.record || {},
          saveResponse: data
        });
        await setBadge("", "#1E40AF");

        return {
          ok: true,
          requiresDuplicateOverride: false,
          data
        };
      }

      async function handleGetTabContext() {
        const tab = await getActiveTab();
        if (!tab) {
          return { ok: true, tab: null, selectedText: "" };
        }
        const capturable = isCapturableUrl(tab.url);
        const selectedText = capturable ? await extractSelectedTextFromTab(tab.id) : "";
        return {
          ok: true,
          tab: {
            id: tab.id,
            url: tab.url || "",
            title: tab.title || "",
      capturable
          },
          selectedText
        };
      }

      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!message || !message.type) return false;

        if (message.type === "CAPTURE_AND_PREVIEW") {
          runCaptureAndPreview({
            tab: null,
            windowId: null,
            preCapturedSelection: typeof message.selectedText === "string" ? message.selectedText : null
          })
            .then((state) => sendResponse({ ok: true, state }))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "CONTENT_CAPTURE_AND_PREVIEW") {
          handleContentCapture(message, sender)
            .then((result) => sendResponse(result))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "PREVIEW_POST_TEXT") {
          handlePreviewPostText(message)
            .then((result) => sendResponse(result))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "SAVE_APPLICATION") {
          handleSaveApplication(message)
            .then((result) => sendResponse(result))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "SAVE_TO_BOARD") {
          handleSaveToBoard(message)
            .then((result) => sendResponse(result))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "GET_TAB_CONTEXT") {
          handleGetTabContext()
            .then((result) => sendResponse(result))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "CLEAR_CAPTURE_STATE") {
          chrome.storage.local
            .remove(STORAGE_KEYS.CAPTURE_STATE)
            .then(() => setBadge("", "#1E40AF"))
            .then(() => sendResponse({ ok: true }))
            .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
          return true;
        }

        if (message.type === "CLEAR_BADGE") {
          setBadge("", "#1E40AF")
            .then(() => sendResponse({ ok: true }))
            .catch(() => sendResponse({ ok: false }));
          return true;
        }

        return false;
      });
