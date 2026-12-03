# Job Board Capture (Manifest V3 Chrome Extension)

A site-agnostic Manifest V3 Chrome extension designed to capture job descriptions and hiring posts from any web page—including LinkedIn feed posts, LinkedIn Jobs, Greenhouse, Lever, Naukri, Indeed, and direct company career pages—and send them to a Google Apps Script + Gemini pipeline for automated role-fit scoring and Kanban job tracking.

## Key Features
- **Universal Page & Feed Capture:** Uses a 3-tier DOM extraction strategy (LinkedIn active/focused post & job detail adapter, semantic `main`/`article` container parser, and universal fallback) to extract clean job descriptions without navigation clutter.
- **Dual Capture Modes:**
  - **Toolbar Popup (`Capture & Analyze Tab`):** Works on any standard `http://` or `https://` web page via `activeTab` and `chrome.scripting`.
  - **Floating Quick-Capture Pill (`Capture to Job Board`):** Injects a non-intrusive action button on major job boards for one-click intake.
- **AI Fit Scoring & Kanban Sync:** Sends structured JSON payloads (`url`, `title`, `source`, `rawText`, `capturedAt`) to a configurable Google Apps Script `doPost` endpoint powered by Gemini to evaluate skill alignment and create a card in the Job Search Command Center.
- **Configurable Settings:** Store and update your Apps Script Web App URL directly in `chrome.storage` without touching source code.

## Project Structure
```text
├── manifest.json          # Manifest V3 config (activeTab, scripting, storage, <all_urls>)
├── popup.html             # Extension popup UI
├── popup.js               # URL validation, scripting injection, and payload dispatch
├── content.js             # Floating quick-capture button & DOM extraction helpers
├── background.js          # Service worker for message routing and network requests
├── styles.css             # Popup and floating pill styling
├── apps-script/
│   └── Code.example.gs    # Reference Google Apps Script doPost + Gemini scoring handler
└── icons/                 # Extension toolbar icons (16, 48, 128)
