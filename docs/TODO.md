# ClawdKit - TODO List

## Pending 🔄

### Critical Priority 🔴

### High Priority 🟠

- **Sessions and Cowork export: what v1.8.0 still leaves out**
  - **Cowork project memory:** `GET /v1/code/memory/channel/<id>` returned 404 "code memory agent not found" on the test account (no project has memory on), so the success shape is unknown. Add it once an account has some
  - **Scheduled tasks:** `GET /api/organizations/<org>/cowork/scheduled_tasks` (name, schedule, `persistent_session_id`, `chat_project_id`). Could go in `_cowork_projects/_scheduled_tasks.md`
  - **Uploaded files in Cowork projects** are listed by name and size only (`attachments[].file_id`); the file download endpoint isn't known yet
  - **Not tried with real paging:** the test account has 23 sessions (one page) and 32 or fewer timeline messages per project, so `cursor` paging on `/v1/code/sessions` and `/channels/<id>/timeline` is untested against the live API (events paging with `cursor` is verified)
  - Popup and browse export panels have no toggle yet; it's Options only ("Include Claude Code sessions and Cowork projects")
  - Never call: `POST /cowork/sessions` (creates a session), any POST under `/v1/code`, anything under `/terminal`, `/client/presence`, `/heartbeat_check`

- **Library artifacts: export remaining content types (steps 4–6; Steps 0 & 3 DONE 2026-12-06)**
  - v1.5.1 fixed structured detection (`Artifact` `structured_content` + `mcp__Claude_Docs__*`, core `type_slug` map, dual short-ID/UUID deduping, skipping `type.url` false positives) and v1.6.0 shipped Step 3 (**Claude Docs** content export via `artifact-fetch.js`, same-origin `claude.ai`, zero new host permissions, Markdown/DOCX/PDF format choice + toggle in popup/browse/options)
  - **Step 0 findings (live-verified 2026-12-06; redacted fixtures in `tests/fixtures/new-artifacts/`):**
    - **Required header:** Every `https://claude.ai/api/frame/*` endpoint requires `X-Frame-CP: go` (+ `credentials: 'include'`); without it, `claude.ai` returns `404 not_found_error`. With it, all `/api/frame/*` endpoints return `200 application/json` same-origin (no new host permissions!).
    - **Slides & Design (Step 4 — needs `https://*.frame.claudeusercontent.com/*` host permission):** File-based (`project/deck.json` + `project/slides/*.html`; `project/canvas.json` + `project/*.dc.html`) on `https://<UUID>.frame.claudeusercontent.com/_f/<VER>/`. Export menus are 100% client-side. `claudeusercontent.com` sends `CORP: same-origin` and NO `Access-Control-Allow-Origin`, so fetching raw files requires background-script fetch + new host permission (ship in its own release + update `privacy-policy.html`).
    - **Sheets (Step 5):** Live bongo collaborative doc rendered/exported 100% client-side via WASM (`sheets_core_wasm_bg.wasm`), no `Claude Docs: export` MCP tool → link-only fallback unless bongo sync protocol is implemented.
    - **Library list (Step 6, same-origin on `claude.ai`):** `GET /api/frame/artifacts?rel=all&empty=exclude&limit=48&org=<ORG_ID>&with_folder=true&through_folders=true&sort=last_viewed` (`X-Frame-CP: go`) returns both `kind: "page"` (new library) and `kind: "snippet"` (legacy). `GET /api/frame/frames?limit=48&org=<ORG_ID>&view=compact` includes `live` version. Note `last_edit.conversation` is only sometimes present, so chat links remain the primary chat↔artifact mapping.
  - **Step 4: Design and Slides** (separate release adding `https://*.frame.claudeusercontent.com/*` host permission + background fetch + `privacy-policy.html` update). **Step 5: Sheets, Data, Whiteboards, Motion.** **Step 6: "Export my Artifacts library" button** using `/api/frame/artifacts` + `/api/frame/frames`
  - Out of scope here: legacy `update` edits are never applied and every create/update call becomes its own file (separate legacy bug)

- **Prepare for new model families (e.g. Mythos)**
  - Source of truth: [Anthropic model IDs and versions docs](https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions)
  - Current `formatModelName` regex in [chrome/utils.js](../chrome/utils.js) hardcodes family ∈ `{sonnet, opus, haiku}` — anything else (e.g. expected `claude-mythos-preview`) falls through to raw-ID display and gets no badge color
  - Test coverage now pins this behavior — [tests/utils.test.js](../tests/utils.test.js) "unknown family fallthrough" suite will fail loudly the day Anthropic ships a new family, prompting a regex bump + new badge CSS class
  - When a new family lands, the change is small:
    1. Add family to the `(sonnet|opus|haiku)` regex group in `formatModelName`
    2. Add an `if (model.includes('mythos'))` branch in `getModelBadgeClass`
    3. Add `.mythos` CSS class with brand color in popup.html, browse.html, content.css
    4. Add timeline entry to `DEFAULT_MODEL_TIMELINE` once it becomes the default on claude.ai
  - Note: `-preview` suffix breaks the version-segment regex (expects `\d{1,2}`); needs special-casing or a broader regex if Anthropic stabilizes that naming
  - Bedrock/Vertex prefixes intentionally out of scope — claude.ai never serves those

- **`DEFAULT_MODEL_TIMELINE` maintenance**
  - **5.x generation added (v1.4.7)** — claude-opus-5, sonnet-5, fable-5, opus-5-5, sonnet-5-5, fable-5-1 now in timeline
  - Every time claude.ai bumps its default model, add an entry; otherwise old null-model conversations get inferred to a now-stale model
  - Sanity check in [tests/utils.test.js](../tests/utils.test.js) confirms every entry parses cleanly through `formatModelName` (catches typos)
  - Future: consider sourcing from a JSON config file or remote endpoint instead of hardcoded array

- **Track model changes per conversation**
  - **Phase 1 capture SHIPPED (v1.9.3)** — `recordModelSnapshots()` in `content.js` writes `modelSnapshots` to `chrome.storage.local` every time the conversation list is fetched (browse page load or popup "Export All"), not just on export. Stores `{firstSeen, firstSeenAt, current, currentAt, history[]}` per conversation UUID; raw API model only, never an inferred guess.
  - **Browse-table display SHIPPED (v1.9.4, revised v1.9.12, configurable v1.9.14)** — Model column shows either the original (first-seen) or current model via `getDisplayModel()`, controlled by the `modelDisplay` preference (default 'original'). Bounced chats get a `*` marker with a tooltip showing the "other" model ("Originally X" when displaying current, "Now using X" when displaying original). Options page "Model Display" section lets users switch.
  - Still pending: surface the snapshot in JSON exports (sidecar or inline field); optionally a dedicated "current model" column or filter for bounced chats
  - `conversation.model` from the API is the *current* model only — when chats get bounced (deprecation, guardrails kicking to Sonnet 4, etc.) the original model is lost
  - Symptom: chats created before Sonnet 4.5 existed now show "Sonnet 4.5" because that's their current default
  - 
  - **API does NOT preserve per-message model data** — confirmed by inspecting an exported JSON; messages have no `model` field. Anthropic doesn't track this server-side (in this endpoint at least).
  - Approach: snapshot tracking on our side
    - On every export, record `{conversationId, model, timestamp}` to `chrome.storage.local`
    - First export of a chat = first known model (call it "first-seen" not "created with" — we can't know the real original for chats that pre-date this feature)
    - On subsequent exports, if `model` changed since last entry, append a new history entry
    - Include this history array in JSON exports (sidecar or inline field)
  - Limitations
    - For chats that existed before tracking starts, original model is unknowable — fall back to date-inference via `DEFAULT_MODEL_TIMELINE` and label it "inferred"
    - Misses bounces that happen between two exports of the same chat
  - UI plan
    - Phase 1: just record the data + show "first-seen" and "current" models in JSON export
    - Phase 2 (later): two sortable columns in browse table; for now sort by current model only
  - Note: `DEFAULT_MODEL_TIMELINE` is duplicated in [browse.js](../chrome/browse.js) and [content.js](../chrome/content.js) — keep in sync

- **Light theme overhaul**
  - Whole light theme needs work — readability, contrast, color choices across the board
  - Subsumes the existing "model badge color contrast" issue (Sonnet/Opus/Haiku badges hard to read in light mode)
  - Audit every component (popup, browse, options, settings dropdown, modals, toasts) against the dark theme as the reference
  - Consider whether to design light from scratch rather than tweak — current colors feel like dark-mode values dropped onto a light background

### Medium Priority 🟡

- **Claude Duet (checked 2026-12-17, nothing to export yet)**
  - The `/duet` page can't be opened by browser automation, so it was traced through claude.ai's JS instead. The only Duet specific code is routes (`/duet`, `/duet-invite/<code>`, `/claude-duet-waitlist`), analytics events and a "Claude Duet" chat title. No Duet API endpoint exists
  - The test account has no Duet data: no `is_multiplayer` chats and no channels with members or guests. Its messaging UI ("message from a teammate / team lead / another session") is shared with Cowork projects, so Duet data most likely shows up as channels or sessions (see the High Priority item). Recheck once an account actually uses Duet (Rechecked 2026-12-17 after Duet access was granted: the extension still can't open `/duet`, there is still no Duet API, and the only Duet item is a normal chat already covered by the chat export. Cowork projects are exported since v1.8.0, so Duet data that lands there is covered too)

- **Personal preferences and memory in the popup UI**
  - Memory export (v1.7.0) is controlled only from Options; consider a toggle in the popup and browse export panels like "Fetch library artifacts"

- **Artifact indicators in browse table**
  - Show icon next to conversation name if it contains artifacts
  - Add filter options in funnel dropdown: with artifacts / without artifacts
  
- **Artifact search/filter in browse view**
  - Add ability to search or filter conversations by artifact content
  - Filter by artifact filename, type, or whether artifacts exist
  - Helps find specific artifacts across all conversations

- **Contact dev / feedback link**
  - Add to settings dropdown on browse page
  - Way for users to reach out (feedback, bug reports)
  
- **PDF export for artifacts**
  - Generate PDF versions of artifacts
  - Useful for documentation and sharing

- **Memory export (global and project-specific)**
  - Export custom instructions and memory from Claude.ai
  - Support both global/account-level memory and project-specific memory
  - Allow backup and archival of configured AI behavior and context

- **Claude Code export**
  - Support exporting Claude Code conversations
  - Handle code-specific content and artifacts

- **Local sync / export folder mode**
  - User defines a local export directory
  - Extension compares current Claude data against exported files to detect changes
  - Git-like approach: diff actual content, not just timestamps
  - More accurate than timestamp-based new/updated detection
  - Timestamp-based tracking (green dots) remains as the default for users who don't configure a folder
  - Would need File System Access API or similar for folder read/write
  - Consider: incremental sync (only export changed conversations) vs full re-export

- **Google Drive integration**
  - Link/sync exports to Google Drive

- **Remove claude.ai tab dependency**
  - Use `chrome.cookies` API to read claude.ai session cookies directly
  - Make API calls from background worker / browse page without needing a relay tab
  - Would allow browse page and auto-detection to work without an open claude.ai tab
  - Requires adding `cookies` permission to manifest

- **Robust filter**
  - Filter by project, model, artifact

- **Advanced settings menu**
  - Verbosity toggle & Debug log
  - Language settings
  - Custom CSS
  - Regex mode
  - Custom date/time format
    - Custom format string (e.g. `%d/%m/%Y %H:%M`)
    - Toggle time display on/off

- **Don't ask for Organization ID if it's empty**
  - If the user hasn't set this, display "[Auto]" in the id field of the browse settings popup window

### Low Priority 🟢

- **True cancellation of in-flight bulk export fetches**
  - Cancel button currently hides the modal immediately, but in-flight batch fetches still run in the background until they finish
  - Wire up an `AbortController` so the actual `fetch()` calls and ZIP work get aborted on cancel
  - Mostly cosmetic — saves a few seconds of wasted bandwidth + CPU per cancel

- **In-popup changelog / "What's new"**
  - Link to summary of changes on version bump
  - Surfaces UI updates so changes aren't jarring
  
- **Branch export options**
  - Add option to export all branches vs. only current branch
  - Currently markdown/text only export current branch, JSON exports all
  - Let users choose their preference for all formats
  - Useful for preserving alternate conversation paths

- **Model name/ID toggle in table**
  - Click on model name to toggle between display name and model ID

- **Regex search**
  - Option to use regex patterns in the search bar
  - Toggle between plain text and regex mode

- **Help / tutorial in settings menu**
  - Add a help/getting started option to the settings dropdown
  - Quick overview of features, export options, keyboard shortcuts

- **Minor UI improvements**
  - Export progress spinner
  - Test connection spinner

- **Mark all as..."
  - Condense "Mark all as exported" and "Mark all as new" to a "Mark all as..." submenu with "New" and "Exported" options

- **Update screenshots**
  - Include browse page and popup
  - Include dark and light mode
  - 1280x800 or 640x400 jpeg or 24-bit png (no alpha)

## Bugs 🐛

(none currently open)

## Completed ✅

- **Uninstall feedback form** (v1.8.3): page on GitHub Pages (docs/feedback.html), opened with runtime.setUninstallURL, answers saved by a Google Apps Script endpoint (tools/uninstall-feedback) to a private Sheet

- **Rate and GitHub star prompt** (v1.8.2): popup card with usage gates, snooze and never-ask, plus permanent links in Options

- **Export All progress outside the popup** (v1.8.1)
  - Export All already ran in the claude.ai tab, so closing the popup didn't stop it, but all feedback lived in the popup's response callback
  - content.js `createExportAllRun` shows an on-page panel (Stop and save, beforeunload warning) and sends `exportAllProgress` to background.js, which stores `exportAllState`, sets the toolbar badge, and marks the run stopped when its tab is closed or reloaded
  - Popup renders the stored state live (`describeExportAllState` in utils.js), pings the tab (`exportAllStatus`) so a state left over from a crash or restart isn't shown as running, and blocks a second start; tests in `tests/export-progress.test.js`
  - Not covered: Browse page exports still run inside the browse tab and stop if it closes (they already show their own progress bar)

- **Claude Code sessions and Cowork projects export** (v1.8.0)
  - Export All (popup) and full Browse exports add `_claude_code_sessions/` (one Markdown file per session plus a README index) and `_cowork_projects/` (one folder per project: messages, threads, artifact links, agent log)
  - All reads are GETs on `claude.ai/v1/code` with `anthropic-version: 2023-06-01`, `anthropic-beta: ccr-byoc-2025-07-29,ccr-triggers-2026-01-30`, `x-organization-uuid`. Sessions `GET /sessions?limit=100`, events `GET /sessions/<id>/events?limit=200` (newest first, `cursor=<next_cursor>`, sorted by `sequence_num`), projects `GET /channels?scope=all`, feed `GET /channels/<id>/timeline`, threads `GET /channels/<id>/threads/<root id>`, artifacts `GET /channels/<id>/artifacts`
  - Cowork agents reply through `mcp__hearthbot__post_message` / `message_thread` tool calls and wake on `<wake ...>` user turns; the agent log shows those as posts and project events. Project agent sessions are left out of the session list so nothing is exported twice
  - Duet rechecked 2026-12-17 with Duet access: still no Duet API, and the only Duet item on the account is a normal chat ("Claude Duet channels guide") that the chat export already covers
  - "Include Claude Code sessions and Cowork projects" toggle in Options (on by default); tests in `tests/code-sessions-export.test.js`

- **Memory export** (v1.7.0)
  - Export All (popup) and full Browse exports add a `_memory/` folder; project exports add `context/memory/` and link it from `CLAUDE.md`
  - Covers file based memory (`POST /melange/list` + `/melange/read`), classic memory (`GET /memory`, `?project_uuid=`), and personal preferences (`GET /api/account_profile`)
  - "Include memory" toggle in Options (on by default); tests in `tests/memory-export.test.js`

- **Library artifacts: structured detection & Claude Docs content export** (v1.5.1 – v1.6.0)
  - Step 0 live discovery completed on `claude.ai/artifacts`, Docs, Slides, Sheets, Design, and `chat_conversations/...?tree=True`; redacted fixtures saved in `tests/fixtures/new-artifacts/`
  - v1.5.1: `collectArtifactRefs` parses `Artifact` `structured_content` and `mcp__Claude_Docs__*` tool results, unifies 22-char viewer links + UUIDs, maps exact Anthropic `type_slug` UUIDs, extracts Docs tab IDs (`lids.f`), and ignores `type.url` type-definition UUIDs
  - v1.6.0: new `artifact-fetch.js` (`resolveArtifactRefs` + `resolveLibraryArtifactsForConversation`) downloads Claude Docs via same-origin `GET /api/frame/<UUID>` + `POST /api/frame/mcp/call` (`X-Frame-CP: go`, cookies, no new host permissions), max 2 concurrent, 15 s timeout, per-export cache, graceful link-only fallback with failure reason in `_library_artifacts.md`
  - Wired into Chrome + Firefox manifests, `background.js`, `content.js`, `browse.html`/`browse.js` (single, bulk, project), and added persisted "Fetch library artifacts" toggle + Docs format selector (`Markdown`/`DOCX`/`PDF`) in Popup, Browse, and Options

- **Library artifacts: detection and links** (v1.5.0)
  - `collectArtifactRefs(data)` finds claude.ai/artifact and claude.ai/code/artifact links in assistant messages on the current branch (text, tool input, tool results), one per id; skips content the legacy extractor already exports
  - `extractArtifactFiles` appends `_library_artifacts.md` when links exist, so every ZIP layout (nested, flat, Export All, browse bulk, project export) carries it and ref-only chats count as having artifacts
  - Markdown/Obsidian, text and HTML/PDF renderers add a link line where each artifact appeared
  - Legacy output pinned by snapshot tests in `tests/legacy-regression.test.js`

- **Bookmarks** (v1.2.5)
  - ☆/★ button injected into `[data-testid="human-turn"]` and `[data-testid="ai-turn"]` (fallback: `-inner` variants)
  - `handleBookmarkClick()` in content.js: toggles star, saves `{ id, conversationId, conversationName, messageText (300 chars), sender, createdAt }` to `chrome.storage.local.bookmarks`
  - Star state restored on page load via `_bmLoad()` + first-100-char text match against stored bookmarks
  - Browse page: "Bookmarks" nav item + `showBookmarksView()` / `exitBookmarksMode()` toggle; `displayConversations()` calls `exitBookmarksMode()` automatically on return
  - `storage.onChanged` in browse.js refreshes count badge and re-renders table if bookmarks view is active
  - Fixed: PDF option missing from browse page `#exportFormat` selector

- **PDF export** (v1.2.4)
  - `convertToHTML(data, conversationId, options)` in `utils.js` — self-contained HTML with embedded CSS (`_PDF_CSS`)
  - `_htmlEsc()` and `_mdToHtml()` internal helpers: fenced code block extraction + placeholder restore, inline code, bold/italic, paragraph splitting
  - Opens as blob URL in new tab via `<a target="_blank">` click pattern; 60s cleanup timeout
  - Generated HTML has sticky "Print / Save as PDF" button + `@media print` stylesheet; no auto-print script
  - Bulk export (exportAll, browse bulk) shows "single export only" error/toast — PDF stays one conversation at a time
  - `prefers-color-scheme: dark` support in generated HTML

- **Continue from Here** (v1.2.3)
  - "Continue from here ↗" button injected at the bottom of each Claude response (`[data-testid="ai-turn"]` → fallback `[data-testid="ai-turn-inner"]`)
  - Click → fetches full conversation, walks branch to N-th Claude message, sets `current_leaf_message_uuid` to that message's UUID, runs `convertToMarkdown()` (with artifacts/thinking off), copies result to clipboard
  - Index determined at click time by `allBtns.indexOf(btn)` to handle DOM re-renders
  - MutationObserver on body (debounced 300 ms) re-injects buttons as new messages appear
  - Selector cached in `_cfhSel`; resets automatically when selector yields no matches (e.g. after navigation)
  - Clipboard: `navigator.clipboard.writeText()` with `execCommand('copy')` fallback
  - Toast reuses `showCtToast()` from keyboard shortcuts section

- **Keyboard shortcuts** (v1.2.2)
  - `Alt+E`: quick export current conversation as Markdown; on-page toast shows result
  - `Alt+B`: open Browse page in a new tab
  - **Ctrl+Enter to send** toggle in Options → Keyboard (`chrome.storage.sync.keyboardShortcuts.enterBehavior`)
  - Enter/Ctrl+Enter swap uses `execCommand('insertText', '\n')` for newline in contenteditable editor; `[data-testid="send-button"]` click to send
  - `initKeyboardShortcuts()` in content.js; listener stored on `window._ctKbListener` for clean re-registration on settings change

- **Wide Mode** (v1.2.1)
  - Toggle in Options → Appearance removes claude.ai's conversation and input max-width constraints
  - CSS targets `[data-testid="chat-input-grid-container"]`, `[data-testid="conversation-turn-wrapper"]`, and `main .mx-auto`
  - Applied via `body[data-ct-wide]` attribute; `storage.onChanged` updates live when toggled from options
  - Chrome + Firefox parity; preference stored in `chrome.storage.local.wideMode`

- **Obsidian-ready export** (v1.2.0)
  - "Obsidian" format option added to popup, browse page, and all export paths (Export Current, Export All, bulk browse export)
  - Exports standard Markdown with YAML frontmatter: `title`, `date`, `model`, `source`, `tags`
  - `convertToObsidian()` and `obsidianFilename()` in `utils.js` — reuses `convertToMarkdown()` for the body
  - Configurable filename template in Options → Export (tokens: `{{date}}`, `{{title}}`; default: `{{date}}-{{title}}`)

- **Counter integration** (v1.1.0)
  - Merged the standalone Counter extension into ClawdKit
  - Token count with mini progress bar (200k context limit), cache timer countdown, session (5h) and weekly (7d) usage bars with reset countdowns
  - Bridge architecture: page-context script intercepts `fetch()` and SSE streams, relays data via `window.postMessage`
  - Uses vendored `o200k_base` tokenizer (~2MB) for approximate token counting
  - Isolated namespace (`globalThis.ClaudeCounter` / `.cc-*` CSS) — no conflicts with exporter code
  - Added `counter/` (7 files) and `vendor/o200k_base.js` to both Chrome and Firefox builds
  - Updated manifests, background scripts, and web_accessible_resources

- **Per-chat subfolders in batch ZIPs** (v1.10.18)
  - Export All, Browse export, Project export: each chat now gets its own subfolder (`ChatName/ChatName.md`)
  - Consistent structure across all three export modes and all artifact settings

- **Uploaded file export (wiggle files)** (v1.10.18)
  - Files uploaded to Claude.ai (images, PDFs, Excel, etc.) are fetched from the wiggle API and included in `attachments/` subfolder
  - Covers all export modes: single-chat Export Current, Export All, Browse export, Project export
  - Flat mode prefixes uploaded files with conversation name to avoid collisions
  - Pasted text snippets (from message.attachments) also saved as individual files in `attachments/`

- **Export Project** (v1.10.18)
  - Export a full project ZIP from the browse page including chats, artifacts, and knowledge files
  - Per-chat subfolders in `context/chats/` with artifacts in `context/artifacts/`

- **Import Backup: ask mode before opening file picker** (v1.10.17)

- **Removed redundant "View" button from browse table** (v1.10.9)
  - Chat name in the Name column is already a clickable link to the conversation; the "View" button duplicated that. Removed the button, handler, and `.btn-view` CSS. Narrower Actions column lets table `min-width` drop from 1200px to 1100px.

- **Removed redundant "Organization ID not set up" popup banner** (v1.9.9)
  - Org ID auto-detected on every export action (v1.8.12) made the upfront banner redundant
  - Dropped the `#setupNotice` div, the load-time auto-detect-or-warn check, and the options-page link handler
  - Manual override on the options page is preserved as the fallback per the original TODO guidance
  - Export-button error message now reads "Could not detect Organization ID. Make sure you are on a claude.ai tab." instead of pointing at the removed link

- **Artifact format conversion** (v1.3.0)
  - Support for Original/Markdown/Text/JSON formats
  - Code files always kept in original format
  - Non-code markdown documents convert to selected format

- **Flat artifacts export** (v1.4.0)
  - Independent from nested artifacts option
  - Both can be enabled simultaneously for dual export
  - Flat: exports with `ConversationName_filename` prefix

- **UI reorganization** (v1.5.0-1.5.1)
  - Header 1: Title (left), Stats (right)
  - Header 2: Projects dropdown (left), Search (center), Export controls (right)
  - Removed Model filter dropdown (use column sorting instead)
  - Wider search bar (400px → 500px)
  - Wider table container (1400px → 1600px)

- **Artifact extraction fixes** (v1.5.2)
  - Added support for `code_block` display format (newer artifacts)
  - Maintained support for `json_block` format (older artifacts)
  - Fixed missing artifacts in newer conversations

- **Nested/Flat independence** (v1.5.3)
  - Made nested and flat artifact exports independent options
  - Can export in one or both formats simultaneously

- **Export filename improvements** (v1.5.4)
  - Changed from date to datetime format
  - Format: `claude-exports-2025-10-31_14-30-45.zip`
  - Prevents file collisions on same-day exports

- **Progress bar accuracy** (v1.5.4)
  - Fixed to count all scanned conversations
  - Includes skipped conversations (no artifacts when chats disabled)

- **Projects API support** (v1.6.0)
  - Fetch projects from `/api/organizations/{orgId}/projects`
  - Populate Projects dropdown with user's projects
  - Filter conversations by selected project
  - Renamed export files from 'claude-conversations-*' to 'claude-exports-*'

- **Flat artifacts bug fix** (v1.6.1)
  - Fixed: artifacts only extracted if 'Artifacts nested' was checked
  - Now extracts artifacts if EITHER nested OR flat is checked

- **Projects column** (v1.6.2)
  - Added 'Project' column after 'Name' column
  - Display project name or '-' if no project assigned
  - Full sorting capability for Project column
  - Multi-level sorting with shift+click

- **Flat-only artifacts export** (v1.7.0)
  - When ONLY 'Artifacts flat' is checked (no chats, no nested):
    - Export all artifacts from all conversations into single root folder
    - No conversation subfolders - everything in one big folder
    - Each artifact prefixed with conversation name
    - Filename: `claude-artifacts-{timestamp}.zip` (distinguishes from other exports)

- **Firefox support** (v1.8.0-1.8.1)
  - Complete Firefox-compatible version with Manifest V2
  - Separate chrome/ and firefox/ folders with standalone extensions
  - Mozilla-signed .xpi for permanent installation (v1.8.1)
  - Consolidated installation documentation in INSTALL.md
  - Theme syncing between popup and browse window
  - Local timezone support in export filenames
  - Cleaner filename format (YYYYMMDD-HHMMSS)

- **Markdown export formatting** (v1.8.5)
  - `### Thinking` and `### Pasted` headers with quadruple-backtick code blocks
  - Clear visual hierarchy (## Speaker → ### Content type)

- **Pasted text attachment export** (v1.8.5)
  - Exports pasted content with `### Pasted` header and quadruple-backtick code block

- **Store publishing & README update** (v1.8.6-1.8.7)
  - Published to Chrome Web Store and Firefox Add-ons
  - Added store links to README, renamed to "Manual Installation" section
  - Claude Sonnet 4.6 model support
  - Smart model name parsing (no more hardcoded lookup table)
  - Removed `plaintext` language tag from thinking/pasted code blocks

- **Bulk export & script injection fixes** (v1.8.8)
  - Export All from popup now always creates a ZIP (was downloading individual files for markdown/text)
  - JSON Export All now fetches full conversation data per chat (was only exporting summary list)
  - background.js re-injects all three content scripts on reload (fixes "not defined" errors)
  - Removed stale export_summary.json toast reference

- **Automatic organization ID detection** (v1.8.12)
  - Auto-detects org ID from Claude.ai API on every export action (always fresh)
  - Eliminates manual configuration step for most users
  - Falls back to stored org ID if auto-detect fails
  - Fixes issue where manually-set org ID becomes stale

- **New/updated conversation tracking** (v1.8.13)
  - Green dot indicator for conversations not yet exported or updated since last export
  - Status filter dropdown (All / New+Updated / Previously exported)
  - Auto-selects new/updated conversations on browse page load
  - Export timestamps tracked across all export flows

- **Settings dropdown menu** (v1.9.0)
  - Gear icon replaces theme toggle on browse page, opens dropdown
  - Theme toggle, org ID display, mark all exported/new, test connection
  - Gear icon in popup header opens options page

- **Export progress indicator on browse page** (v1.9.1)
  - Show progress bar when exporting from browse view
  - Display current conversation being processed
  - Provide visual feedback during large exports

- **Elaborate README acknowledgments** (v1.9.1)
  - Expand "Written in collaboration with Claude Code" with more detail

- **Click org ID to copy to clipboard** (v1.9.1)
  - Click the org ID row in the browse settings dropdown to copy it
  - Toast confirms "Org ID copied to clipboard"

- **Vitest unit tests for `utils.js`** (v1.9.2)
  - 52 tests covering core export logic, model name parsing, and the recently-fixed bugs
  - Regression coverage for `tool_use.name === 'artifacts'` filter, branch traversal, file extension mapping
  - `npm test` from `src/`; tests live in `src/tests/`
  - Canonical source is `chrome/utils.js`; `firefox/utils.js` mirror must stay in sync

- **Extract model utilities to `utils.js`** (v1.9.2)
  - Moved `formatModelName`, `getModelBadgeClass`, `DEFAULT_MODEL_TIMELINE` out of `content.js`/`browse.js` into shared `utils.js`
  - Doc-linked the Anthropic model-ID schema in code comments

- **Backup & Restore for extension data** (v1.9.5)
  - Options page can download all `chrome.storage.local` + `chrome.storage.sync` data to a JSON file and restore it
  - Solves uninstall/reinstall data loss, and migration between separate extension builds (store vs. GitHub) which have separate storage
  - Backup file is structured `{ _meta, local, sync }`; restore validates `_meta.app` and confirms before overwriting
  - v1.9.6: "Advanced Options" link added to the browse settings dropdown (between Time and Test connection) so the options page is reachable from the browse view
  - v1.9.7: backup/restore logic moved to shared `utils.js`; reachable from the browse dropdown via a "Backup/Restore Database" hover submenu. Date/Time format toggles moved out of the dropdown into the options page.
  - Future enhancement: smart per-key merge on restore (e.g. union `modelSnapshots`, keep earliest `firstSeen`) instead of overwrite

- **Markdown export: truncated flag + attachment metadata** (v1.9.8)
  - Markdown export now includes the `truncated` flag and per-message attachment info (`file_name`, `file_size`, `file_type`) — parity with what JSON export already provided
  - File attachments render as `### Attachment: name _(size, type)_`; pasted content (no `file_name`) keeps the legacy `### Pasted` label
  - Adopted from upstream commit `318d4a7`; skipped the extension-rename-to-"Local" half (we use the "Beta" suffix convention for testing builds)
