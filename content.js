(() => {
  const BUTTON_ID = "jb-capture-floating-btn";
  const ACTION_BAR_SELECTOR = ".feed-shared-social-action-bar";
  const MAX_TEXT_LENGTH = 12000;

  const postStateMap = new WeakMap();
  let resetTimerId = null;
  let scanScheduled = false;

  function getSelectedText() {
    const selection = window.getSelection();
    return selection ? selection.toString().trim() : "";
  }

  function cleanText(el) {
    if (!el || typeof el.innerText !== "string") return "";
    return el.innerText.replace(/\n{3,}/g, "\n\n").trim();
  }

  function truncateText(text) {
    const trimmed = (text || "").trim();
    if (trimmed.length <= MAX_TEXT_LENGTH) return trimmed;
    return `${trimmed.slice(0, MAX_TEXT_LENGTH).trim()}\n...[truncated]`;
  }

  async function expandSeeMoreInPost(postEl) {
    const candidates = postEl.querySelectorAll(
      ".feed-shared-inline-show-more-text__see-more-less-toggle, .update-components-text__see-more, button.see-more, .feed-shared-update-v2__description button, .update-components-text button"
    );

    let clicked = false;
    for (const btn of candidates) {
      if (btn.disabled) continue;
      if (btn.closest(".feed-shared-control-menu, .feed-shared-social-action-bar")) continue;
      const label = (btn.innerText || btn.textContent || "").trim();
      if (/^(…|\.\.\.)?\s*(see\s+)?more$/i.test(label)) {
        btn.click();
        clicked = true;
      }
    }

    if (clicked) {
      await new Promise((resolve) => window.setTimeout(resolve, 140));
    }
  }

  function extractPostPermalink(postEl) {
    const link = postEl.querySelector(
      'a[href*="/feed/update/"], a[href*="/posts/"], a[href*="/jobs/view/"], a.update-components-actor__sub-description-link'
    );
    if (link && link.href) {
      return link.href;
    }
    const urnNode = postEl.hasAttribute("data-urn")
      ? postEl
      : postEl.querySelector("[data-urn]") || postEl.closest("[data-urn]");
    const urnAttr = urnNode
      ? urnNode.getAttribute("data-urn")
      : postEl.getAttribute("data-id") || "";
    const urn = (urnAttr || "").trim();
    if (urn && /^urn:li:(activity|share|ugcPost):/i.test(urn)) {
      return `https://www.linkedin.com/feed/update/${urn}/`;
    }
    return window.location.href;
  }

  function extractPostDescription(postEl) {
    const actorEl = postEl.querySelector(".update-components-actor, .feed-shared-actor");
    const descEl = postEl.querySelector(
      ".feed-shared-update-v2__description, .update-components-text"
    );
    const entityEl = postEl.querySelector(
      ".update-components-entity, .feed-shared-entity, .feed-shared-article"
    );

    const parts = [cleanText(actorEl), cleanText(descEl), cleanText(entityEl)].filter(Boolean);
    if (parts.length > 0) {
      return parts.join("\n\n");
    }
    return cleanText(postEl);
  }

  async function extractPageJobData() {
    const hostname = (window.location.hostname || "").toLowerCase();
    const pathname = (window.location.pathname || "").toLowerCase();
    const source = hostname.replace(/^www\./, "") || "web";
    const title = (document.title || "").trim();
    const capturedAt = new Date().toISOString();

    let extractedUrl = window.location.href;
    let rawText = "";
    const selectedText = getSelectedText();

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
          await expandSeeMoreInPost(targetPost);
          extractedUrl = extractPostPermalink(targetPost);
          rawText = extractPostDescription(targetPost);
        }
      }
    }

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

  function setButtonState(btn, labelNode, { busy = false, text = "Capture to Job Board", variant = "idle", title = "" }) {
    btn.disabled = busy;
    btn.dataset.state = variant;
    labelNode.textContent = text;
    btn.title = title || "Capture page & highlighted text to Job Board";
  }

  function scheduleReset(btn, labelNode, delayMs) {
    if (resetTimerId) {
      window.clearTimeout(resetTimerId);
    }
    resetTimerId = window.setTimeout(() => {
      setButtonState(btn, labelNode, {
        busy: false,
        text: "Capture to Job Board",
        variant: "idle"
      });
      resetTimerId = null;
    }, delayMs);
  }

  function injectFloatingButton() {
    if (document.getElementById(BUTTON_ID)) return;

    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.className = "jb-floating-capture-btn";
    btn.dataset.state = "idle";
    btn.title = "Capture page & highlighted text to Job Board";

    const dot = document.createElement("span");
    dot.className = "jb-floating-capture-dot";
    dot.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "jb-floating-capture-label";
    label.textContent = "Capture to Job Board";

    btn.appendChild(dot);
    btn.appendChild(label);

    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      if (resetTimerId) {
        window.clearTimeout(resetTimerId);
        resetTimerId = null;
      }

      const selectedText = getSelectedText();

      setButtonState(btn, label, {
        busy: true,
        text: "Analyzing…",
        variant: "busy",
        title: "Extracting job details, capturing tab, and analyzing fit…"
      });

      try {
        const extractedData = await extractPageJobData();
        const response = await chrome.runtime.sendMessage({
          type: "CONTENT_CAPTURE_AND_PREVIEW",
          jobUrl: extractedData.url,
          selectedText,
          extractedData
        });

        if (!response || !response.ok) {
          const errMsg = response?.error || "Capture failed";
          setButtonState(btn, label, {
            busy: false,
            text: "Capture Failed",
            variant: "error",
            title: errMsg
          });
          scheduleReset(btn, label, 3500);
          return;
        }

        if (response.needsActionClick) {
          setButtonState(btn, label, {
            busy: false,
            text: "Click Extension Icon",
            variant: "done",
            title: "Extraction saved — click the Job Board Capture icon in Chrome toolbar to capture & analyze"
          });
          scheduleReset(btn, label, 5000);
          return;
        }

        if (response.popupOpened) {
          setButtonState(btn, label, {
            busy: false,
            text: "Captured",
            variant: "done",
            title: "Preview ready in Job Board popup"
          });
          scheduleReset(btn, label, 2000);
        } else {
          setButtonState(btn, label, {
            busy: false,
            text: "Ready — Open Extension",
            variant: "done",
            title: "Preview ready — click the Job Board Capture extension icon to review and save"
          });
          scheduleReset(btn, label, 4500);
        }
      } catch (err) {
        setButtonState(btn, label, {
          busy: false,
          text: "Capture Failed",
          variant: "error",
          title: err?.message || "Extension communication failed"
        });
        scheduleReset(btn, label, 3500);
      }
    });

    (document.body || document.documentElement).appendChild(btn);
  }

  // --- Inline LinkedIn Post Action Bar Integration ---

  function normalizeScore(rawScore) {
    if (rawScore === null || rawScore === undefined || rawScore === "") {
      return "—";
    }
    if (typeof rawScore === "number" && !Number.isNaN(rawScore)) {
      const val = rawScore > 0 && rawScore <= 1 ? Math.round(rawScore * 100) : Math.round(rawScore);
      return Math.max(0, Math.min(100, val));
    }
    const match = String(rawScore).match(/\d+(\.\d+)?/);
    if (match) {
      return Math.max(0, Math.min(100, Math.round(Number(match[0]))));
    }
    return String(rawScore).trim();
  }

  function getOrCreateBanner(postEl, actionBar) {
    const state = postStateMap.get(postEl) || {};
    if (state.bannerEl && state.bannerEl.isConnected) {
      return state.bannerEl;
    }

    const existing = postEl.querySelector(".kp-post-result-banner");
    if (existing) {
      state.bannerEl = existing;
      postStateMap.set(postEl, state);
      return existing;
    }

    const banner = document.createElement("div");
    banner.className = "kp-post-result-banner";
    actionBar.parentElement.insertBefore(banner, actionBar);

    state.bannerEl = banner;
    postStateMap.set(postEl, state);
    return banner;
  }

  function renderBannerError(postEl, actionBar, message) {
    const banner = getOrCreateBanner(postEl, actionBar);
    banner.classList.add("is-error");
    banner.textContent = message || "Request failed.";
  }

  function renderResultBanner(postEl, actionBar, state) {
    const banner = getOrCreateBanner(postEl, actionBar);
    banner.classList.remove("is-error");
    banner.textContent = "";

    const analysis = state.analysis || {};
    const proposed = state.proposedRecord || {};
    const rec = String(analysis.recommendation || "REVIEW").trim().toUpperCase();
    const score = normalizeScore(analysis.matchScore);

    const header = document.createElement("div");
    header.className = "kp-banner-header";

    const scoreLine = document.createElement("span");
    scoreLine.className = "kp-banner-score-line";

    const recSpan = document.createElement("span");
    recSpan.textContent = rec;
    if (rec === "APPLY") recSpan.className = "kp-banner-rec-apply";
    else if (rec === "SKIP") recSpan.className = "kp-banner-rec-skip";
    else recSpan.className = "kp-banner-rec-review";

    scoreLine.appendChild(recSpan);
    scoreLine.appendChild(document.createTextNode(` • Fit Score: ${score}/100`));
    header.appendChild(scoreLine);

    if (state.applicationId) {
      const idChip = document.createElement("span");
      idChip.className = "kp-banner-app-id";
      idChip.textContent = `Application ID: ${state.applicationId}`;
      header.appendChild(idChip);
    }

    banner.appendChild(header);

    const company = (proposed.company || "").trim();
    const role = (proposed.role || "").trim();
    if (company || role) {
      const roleLine = document.createElement("div");
      roleLine.className = "kp-banner-role-line";
      roleLine.textContent = [company, role].filter(Boolean).join(" — ");
      banner.appendChild(roleLine);
    }

    if (analysis.reasoning) {
      const reasoningEl = document.createElement("p");
      reasoningEl.className = "kp-banner-reasoning";
      reasoningEl.textContent = analysis.reasoning;
      banner.appendChild(reasoningEl);
    }

    if (state.duplicateNotice) {
      const noticeEl = document.createElement("div");
      noticeEl.className = "kp-banner-notice";
      noticeEl.textContent = state.duplicateNotice;
      banner.appendChild(noticeEl);
    }
  }

  async function runCheckForPost(postEl, actionBar, checkBtn) {
    const state = postStateMap.get(postEl) || {};
    if (state.checking) return state;

    state.checking = true;
    postStateMap.set(postEl, state);

    const prevLabel = checkBtn.textContent;
    checkBtn.disabled = true;
    checkBtn.textContent = "Checking...";

    try {
      await expandSeeMoreInPost(postEl);
      const jobDescription = truncateText(extractPostDescription(postEl));
      const jobUrl = extractPostPermalink(postEl);

      const response = await chrome.runtime.sendMessage({
        type: "PREVIEW_POST_TEXT",
        jobUrl,
        jobDescription,
        title: (document.title || "").trim(),
        source: (window.location.hostname || "").toLowerCase().replace(/^www\./, "") || "linkedin.com",
        capturedAt: new Date().toISOString(),
        notes: "Checked from LinkedIn post action bar"
      });

      if (!response || !response.ok) {
        throw new Error(response?.error || "Preview check failed.");
      }

      const data = response.data || {};
      const analysis = response.analysis || data.analysis || {};
      const proposedRecord = response.proposedRecord || data.proposedRecord || {};
      const score = normalizeScore(analysis.matchScore);

      state.analysis = analysis;
      state.proposedRecord = proposedRecord;
      state.duplicateNotice = "";
      postStateMap.set(postEl, state);

      checkBtn.textContent = `${score}/100`;
      renderResultBanner(postEl, actionBar, state);
      return state;
    } catch (err) {
      checkBtn.textContent = prevLabel || "Check";
      renderBannerError(postEl, actionBar, err?.message || "Failed to evaluate post.");
      throw err;
    } finally {
      state.checking = false;
      checkBtn.disabled = false;
      postStateMap.set(postEl, state);
    }
  }

  async function runAddForPost(postEl, actionBar, checkBtn, addBtn) {
    let state = postStateMap.get(postEl) || {};
    if (state.added || state.saving) return;

    state.saving = true;
    postStateMap.set(postEl, state);
    addBtn.disabled = true;
    const isDuplicateRetry = Boolean(state.requiresDuplicateOverride);
    addBtn.textContent = isDuplicateRetry ? "Saving..." : "Checking & Saving...";

    try {
      if (!state.proposedRecord) {
        addBtn.textContent = "Checking...";
        state = await runCheckForPost(postEl, actionBar, checkBtn);
      }

      addBtn.textContent = "Saving...";
      const response = await chrome.runtime.sendMessage({
        type: "SAVE_APPLICATION",
        record: state.proposedRecord,
        allowDuplicate: isDuplicateRetry
      });

      if (!response || !response.ok) {
        throw new Error(response?.error || "Failed to save application.");
      }

      if (response.requiresDuplicateOverride) {
        state.requiresDuplicateOverride = true;
        state.duplicateNotice =
          response.data?.message ||
          response.data?.error ||
          "Duplicate application detected. Click Save Anyway to add it anyway.";
        postStateMap.set(postEl, state);

        addBtn.classList.add("is-duplicate");
        addBtn.textContent = "Save Anyway";
        addBtn.disabled = false;
        renderResultBanner(postEl, actionBar, state);
        return;
      }

      const appId =
        response.applicationId ||
        response.data?.applicationId ||
        response.data?.id ||
        response.data?.recordId ||
        response.data?.record?.applicationId ||
        response.data?.record?.id ||
        "Saved";

      state.added = true;
      state.requiresDuplicateOverride = false;
      state.duplicateNotice = "";
      state.applicationId = appId;
      postStateMap.set(postEl, state);

      addBtn.classList.remove("is-duplicate");
      addBtn.classList.add("is-added");
      addBtn.textContent = "Added ✓";
      addBtn.disabled = true;

      renderResultBanner(postEl, actionBar, state);
    } catch (err) {
      addBtn.disabled = false;
      addBtn.textContent = state.requiresDuplicateOverride ? "Save Anyway" : "Add";
      renderBannerError(postEl, actionBar, err?.message || "Failed to save application.");
    } finally {
      state.saving = false;
      postStateMap.set(postEl, state);
    }
  }

  function injectPostBarButtons(actionBar) {
    if (!actionBar || actionBar.querySelector(".kp-post-bar-slot")) return;

    const postEl =
      actionBar.closest(".feed-shared-update-v2") ||
      actionBar.closest("article") ||
      actionBar.closest("[data-urn]");
    if (!postEl) return;

    const slot = document.createElement("div");
    slot.className = "kp-post-bar-slot";

    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = "kp-btn-check";
    checkBtn.textContent = "Check";
    checkBtn.title = "Evaluate job fit for this post";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "kp-btn-add";
    addBtn.textContent = "Add";
    addBtn.title = "Save job to Kanban board";

    const existingState = postStateMap.get(postEl) || {};
    if (existingState.analysis) {
      const score = normalizeScore(existingState.analysis.matchScore);
      checkBtn.textContent = `${score}/100`;
    }
    if (existingState.added) {
      addBtn.classList.add("is-added");
      addBtn.textContent = "Added ✓";
      addBtn.disabled = true;
    } else if (existingState.requiresDuplicateOverride) {
      addBtn.classList.add("is-duplicate");
      addBtn.textContent = "Save Anyway";
    }

    checkBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      runCheckForPost(postEl, actionBar, checkBtn).catch(() => { });
    });

    addBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      runAddForPost(postEl, actionBar, checkBtn, addBtn).catch(() => { });
    });

    slot.appendChild(checkBtn);
    slot.appendChild(addBtn);
    actionBar.appendChild(slot);
  }

  function scanFeedPosts() {
    const actionBars = document.querySelectorAll(ACTION_BAR_SELECTOR);
    for (const bar of actionBars) {
      injectPostBarButtons(bar);
    }
  }

  function scheduleFeedScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    window.requestAnimationFrame(() => {
      scanScheduled = false;
      scanFeedPosts();
    });
  }

  function startPostObserver() {
    if (!window.location.hostname.toLowerCase().includes("linkedin.com")) {
      return;
    }
    scanFeedPosts();
    const target = document.body || document.documentElement;
    if (!target) return;

    const observer = new MutationObserver(() => {
      scheduleFeedScan();
    });
    observer.observe(target, { childList: true, subtree: true });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_SELECTION") {
      sendResponse({
        selectedText: getSelectedText(),
        jobUrl: window.location.href
      });
      return true;
    }
    return false;
  });

  function init() {
    injectFloatingButton();
    startPostObserver();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
