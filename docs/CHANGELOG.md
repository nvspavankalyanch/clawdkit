# Changelog

## [1.8.3] - 2026-12-17

### Features
- **Uninstall feedback form** - removing ClawdKit now opens a short, optional form on the ClawdKit website asking why, so problems can be fixed. It only knows the ClawdKit version and browser, never anything from your Claude account, and answers are kept private. The privacy policy explains it

_Published_ (Chrome Web Store and Firefox Add-ons, submitted 2026-12-17)

## [1.8.2] - 2026-12-17

### Features
- **Rate or star ClawdKit** - a small card in the popup asks for a store rating or a GitHub star, but only after a few days of use and at least five exported chats, never on claude.ai pages and never while an export runs or right after one failed. "Not now" waits 30 days, "Don't ask again" or rating ends it for good, and it backs off on its own if ignored. Options also has permanent rate and star links

## [1.8.1] - 2026-12-17

### Fixes
- **Export All progress you can see** - closing the popup never stopped Export All, but it hid all progress. Now a panel at the bottom right of the claude.ai page shows how far along it is (chats, memory, sessions, building the ZIP) and how it ended, and the toolbar icon shows a percentage, then a check mark or "!" when it finishes
- **Stop and save** - the progress panel has a button that stops fetching more chats and downloads what was exported so far
- **No more duplicate exports** - reopening the popup during an export shows its live progress and keeps Export All disabled instead of starting a second run
- **Closing the tab is no longer silent** - the claude.ai page asks before you leave while an export runs, and if its tab is closed or reloaded anyway, the popup says the export stopped and nothing was downloaded

## [1.8.0] - 2026-12-17

### Features
- **Claude Code sessions export** - Export All now adds a `_claude_code_sessions` folder with every Claude Code session on your account (from claude.ai, the desktop app and VS Code). Each session is one Markdown file with its repository, model and dates at the top, then your prompts, Claude's replies, and each tool call with its result folded away. These sessions aren't in the chat list, so they were missing from exports until now
- **Cowork projects export** - Export All also adds a `_cowork_projects` folder with one folder per project: the project's messages with attachments and outputs, each thread in its own file, links to the artifacts made there, and the agent's work log
- **Include Claude Code sessions and Cowork projects option** - a new toggle in Options (on by default). Everything is only read, using your existing claude.ai session with no new permissions

## [1.7.0] - 2026-12-16

### Features
- **Memory export** - Export All now adds a `_memory` folder with everything Claude remembers about you: each memory file (preferences, areas, people, and so on) in its own Markdown file, a README index grouped by category, your personal preferences from Settings, and classic memory for accounts still on the older memory system. Browse exports that include every chat get the same folder
- **Project memory in project exports** - project exports now include that project's memory under `context/memory`, linked from `CLAUDE.md`, when the project has any
- **Include memory option** - a new toggle in Options (on by default) turns memory export off. Memory is only read, never changed, and uses your existing claude.ai session with no new permissions

## [1.6.2] - 2026-12-06

### Fixes
- **Mythos model badge** — Claude Mythos chats (limited-availability models listed on the Anthropic models overview) now get a colored badge in the browse table instead of an unstyled one, in both light and dark themes

## [1.6.1] - 2026-12-06

### Features
- **Claude Fable 5.2 support** — chats with no model recorded that were created on or after Nov 9, 2026 are now labeled Claude Fable 5.2 (`claude-fable-5-2`). Fable 5.2, Mythos 5.2, Opus 5.5, Sonnet 5.5 and Haiku 5.5 are covered by tests for model names and badge colors

## [1.6.0] - 2026-12-06

### Features
- **Claude Docs library artifact content export** — ZIP exports (single chat, Export All, Browse single/bulk, and Project export, both nested and flat) now download Claude Docs library artifacts directly from `claude.ai` using your active session cookies (`X-Frame-CP: go`, no new host permissions). `_library_artifacts.md` updates with each artifact's resolved type and status (`Exported (<filename>)` or the exact fallback reason on 401/403/404/429/timeout). Other library artifact types (Slides, Design, Sheets, etc.) continue to export as links
- **Library artifact export controls** — added a "Fetch Docs" / "Fetch library artifacts" toggle (on by default) and Docs format selector (`Markdown`, `Word (.docx)`, `PDF`, Markdown default) across Popup, Browse, and Options, persisted in `chrome.storage.local`

## [1.5.1] - 2026-12-06

### Fixes
- **Library artifact detection accuracy** — structured parsing of `Artifact` `tool_result` (`structured_content`) and `mcp__Claude_Docs__*` tool results now unifies each artifact's 22-character viewer link and UUID into a single entry (no duplicate rows), maps exact Anthropic `type_slug` UUIDs to real types (`Docs`, `Slides`, `Sheets`, `Design`, `Data`, `Whiteboard`), extracts Docs tab IDs (`lids.f`), and stops treating `structured_content.type.url` type-definition UUIDs as phantom artifacts

## [1.5.0] - 2026-12-05

### Fixes
- **New library artifacts no longer export as nothing** — artifacts created since Sep 16, 2026 (Docs, Slides, Design, Sheets, Data, Whiteboards, Motion) live in your claude.ai artifacts library, and the chat only links to them, so exports silently dropped them. ClawdKit now detects these links and lists each artifact (title, type, link) in `_library_artifacts.md` inside the artifacts folder of ZIP exports, and adds a link line where the artifact appeared in Markdown, Obsidian, text and PDF exports. Chats whose only artifacts are library links now count as having artifacts in Export All and bulk export. The artifacts' content is not downloaded yet; that comes type by type in later versions. No new permissions

### Tests
- Snapshot tests pin the export output for legacy (embedded) artifacts so it can't change by accident

## [1.4.8] - 2026-10-23

### Maintenance
- **claude-haiku-5-5 added to model timeline** — was missing from the 5.x generation entries added in v1.4.7

## [1.4.7] - 2026-10-23

### Maintenance
- **Model timeline updated for 5.x generation** — added claude-opus-5, claude-sonnet-5, claude-fable-5, claude-opus-5-5, claude-sonnet-5-5, claude-fable-5-1 to `DEFAULT_MODEL_TIMELINE`; null-model conversations created after April 2026 now infer the correct model
- **New model families** — `mythos` added to `formatModelName` regex and `getModelBadgeClass`; `fable` was already recognised
- **Context limit updated to 1M tokens** — `CONTEXT_LIMIT_TOKENS` updated from 200k → 1M to match the 5.x generation; token bar scale and tooltip updated accordingly

## [1.4.4] - 2026-06-12

### Features
- **Inline visuals export** — Claude's new in-chat charts/diagrams/visualizations (`visualize:show_widget` tool calls carrying SVG/HTML in `input.widget_code`) are now exported in every format: rendered live in PDF (sandboxed iframe, sized from the SVG viewBox), embedded raw in Markdown/Obsidian (renders in Obsidian preview), labeled `[Visual: …]` blocks in Text, and saved as standalone `.svg`/`.html` files under a `visuals/` subfolder in ZIP artifact exports. The widgets reference claude.ai's host design system (`c-*` color ramps, `t`/`ts`/`th` text classes, `--color-*` variables), so that stylesheet — reconstructed from the visualize tool's own spec, pinned to the light Claude-chat palette regardless of export theme — plus the SVG `xmlns` are baked into every exported visual so they render outside claude.ai

### Fixes
- **PDF print preview now matches the on-screen preview (theme baked in)** — Chrome's print engine forces `prefers-color-scheme: light`, so the dark palette delivered via a media query never applied in the print dialog and dark-mode users got a washed-out light PDF. The selected theme is now baked into the generated HTML as `<html data-theme="dark|light">` with attribute-selector CSS (`:root[data-theme="dark"]`), plus `print-color-adjust: exact` and an `html`-level background so the full page renders dark. The popup/content-script flow detects claude.ai's active appearance (`detectClaudeTheme()` in content.js); the browse page already passed its own theme
- **Duplicate artifacts from `create_file`** — a `create_file` tool_use carrying both `display_content` and `input.path`/`input.file_text` was extracted twice; the `input`-based branch is now a fallback that only fires when `display_content` is absent
- **PDF/Print export — markdown rendering** — `_mdToHtml()` rewritten as a line-by-line block parser. Headings (`#`–`####`), unordered and ordered lists, blockquotes, tables, horizontal rules, links, and strikethrough now render correctly instead of appearing as raw markdown syntax in the print preview
- **PDF export from browse page** — `exportConversationToPdf()` was called but never defined, causing a `ReferenceError` crash on every per-row PDF export from the browse page; the function is now implemented in `utils.js`
- **PDF CSS** — added styles for `h2`–`h4`, `ul`/`ol`/`li`, `blockquote`, `hr`, `table`/`th`/`td`, `a`, `s` to properly render the new HTML elements

## [1.4.3] - 2026-06-11

### Fixes
- **Token count and cache timer not visible** - claude.ai removed `[data-testid="chat-menu-trigger"]` from the top bar; `attachHeader()` now falls back to mounting above the usage line when that element is absent. Reattach wait also reduced from 60s to 5s so the fallback kicks in quickly.

### Docs
- **Privacy policy redesign** — `docs/privacy-policy.html` now matches the extension's clay/paper theme (Bricolage Grotesque + Hanken Grotesk, popup color palette), uses the real extension logo, and adds a persisted light/dark theme toggle and favicon

## [1.4.2] - 2026-06-10

- **Auto-select new/updated on load** — the browse page now pre-selects new/updated conversations when it loads, so they're immediately ready for bulk export
- **Obsidian filename live preview** — the options page template field now shows a live preview of the resulting filename (rendered through the same `obsidianFilename()` used by exports) as you type

## [1.4.1] - 2026-06-10

### Fixes
- **Firefox redesign parity** — the redesigned browse page referenced `browse-init.js`, which only existed in the Chrome build, leaving the Firefox browse sidebar, theme controls, and export panel uninitialised. Added `browse-init.js`, `popup-sync.js`, and `options-init.js` to the Firefox build.
- **Firefox popup/options controls dead (CSP)** — the redesigned popup and options pages used inline `<script>` blocks, which Firefox MV2's default extension-page CSP (`script-src 'self'`) blocks. Externalised them to `popup-sync.js` / `options-init.js` (same files as Chrome), restoring the segmented format buttons, toggle switches, and radio cards.

## [1.4.0] - 2026-06-08

- **Folder Organization** — color-coded folders in the browse page sidebar; drag conversation rows onto folders to assign them; click a folder to filter the table; bulk-assign selected conversations via "Move to folder" dropdown; "Unfiled" virtual folder; folder data stored in chrome.storage.local and included in Backup/Restore

## [1.3.0] - 2026-06-08

- **Full-Text Search** — search message content (not just titles) via IndexedDB; text indexed automatically on every export; "Build full index" action indexes all conversations; content search mode toggle in the search box; matching conversations show a highlighted snippet; index coverage shown in the banner and settings dropdown

## [1.2.11] - 2026-06-03

### Fixes
- **PDF export theme and print styling** — removed the image-backed direct PDF renderer after browsers blocked canvas export with `Tainted canvases may not be exported`. PDF export now opens the styled print page again, passes the selected Light/Dark theme explicitly, and draws a printable SVG page background with zero print margins so the saved PDF can match the dark preview instead of collapsing to plain text.
- **PDF bulk export guardrails** — PDF is now blocked earlier for Export All and Browse bulk-selection flows, while single-conversation PDF export remains available from Export Current and per-row Browse exports.

## [1.2.10] - 2026-06-03

### Fixes
- **PDF "Print / Save as PDF" button did nothing** — the button used an inline `onclick="window.print()"` handler. Contrary to the v1.2.9 note, `about:blank` *does* inherit the opener's origin and CSP (claude.ai's strict policy in the content script, the extension's own policy on the browse page), both of which block inline event handlers — so the click was silently ignored. Removed the inline handler and now wire the button via `addEventListener` from the opener context (content.js / browse.js), which isn't subject to the document's CSP. Also focuses the new tab so the button is immediately usable. Applied to both Chrome and Firefox, popup and browse flows.

## [1.2.9] - 2026-06-03

### Fixes
- **PDF print button** — replaced `blob:` URL approach with `about:blank` + `document.write()`. Blob URLs inherit claude.ai's Content Security Policy which blocks inline `onclick` handlers, making the "Print / Save as PDF" button do nothing. `about:blank` has no origin and no inherited CSP, so the button works correctly.

## [1.2.8] - 2026-06-03

### Fixes
- **Stale content script after update** — background.js now clears the injection guard (`claudeExporterContentScriptLoaded` + `ClaudeCounter.__started`) before re-injecting on install/update, so already-open claude.ai tabs get the latest code instead of silently keeping the old version. This was the root cause of "PDF exports as JSON" — the old content.js had no PDF handler.

## [1.2.7] - 2026-06-03

### Fixes
- **PDF export (popup + browse)** — replaced anchor-click `target="_blank"` with `window.open()` so popup blockers no longer silently swallow the new tab; a clear error message is shown if the tab is still blocked
- **Export All — Extended thinking** — `includeThinking` was missing from the `exportAllConversations` message; bulk exports now correctly include thinking blocks when the toggle is ON
- **Artifact format — Text option** — added "Text" as a fourth artifact format button in the popup (matching the browse page which already had it)
- **ZIP error handling** — converted five fire-and-forget `zip.generateAsync().then().catch()` chains to `await`; if generation fails the popup now reports the error instead of falsely showing "success"

## [1.2.6] - 2026-06-03

### Fixes
- **Popup format buttons** — added `white-space: nowrap` to prevent label wrapping with 5 buttons; renamed "Plain text" → "Text" for better fit
- **Browse bulk export (PDF)** — removed stale `button.disabled = false` / `button.textContent` reset lines in the PDF early-return path (button was not being re-enabled properly after the toast)

## [1.2.5] - 2026-06-03

### Features
- **Bookmarks** — star any message on claude.ai with a ☆ button injected at the bottom of each message (human and Claude). Clicking toggles between ☆ (unstarred, subtle) and ★ (gold, bookmarked). Star state persists and is restored when revisiting a conversation. Bookmarks view in Browse page sidebar (star icon nav item) shows all starred messages across conversations — columns: Conversation, Message preview, Sender, Date, Remove. Count badge on sidebar updates live via `storage.onChanged`. Stored in `chrome.storage.local.bookmarks`.
- **Browse page PDF** — fixed missing PDF option in the browse page export format selector (was present in popup but missing from browse).

## [1.2.4] - 2026-06-03

### Features
- **PDF export** — "PDF" format option in the popup and browse page format selectors. Generates a self-contained, print-ready HTML file (opened in a new tab) with a "Print / Save as PDF" button. No external library — uses the browser's native print engine. Supports thinking blocks, attachments, and artifacts. Respects `prefers-color-scheme` for both screen preview and print. Bulk PDF export shows a "use single export" message instead; popup "Export all" with PDF returns a clear error.

## [1.2.3] - 2026-06-03

### Features
- **Continue from Here** — a "Continue from here ↗" button appears at the bottom of each Claude response. Clicking it fetches the conversation from the API, truncates to that message, converts to Markdown, and copies to clipboard. A toast shows the message count and prompts pasting into a new conversation. Works via `getCurrentBranch()` + leaf UUID swap so the existing `convertToMarkdown()` function handles the truncation. DOM injection uses `MutationObserver` with debouncing; selector auto-detected and cached per page load.

## [1.2.2] - 2026-06-03

### Features
- **Keyboard shortcuts** — always-active on claude.ai tabs:
  - `Alt+E` — export current conversation as Markdown (shows an on-page toast with result)
  - `Alt+B` — open Browse page in a new tab
- **Ctrl+Enter to send** — toggle in Options → Keyboard. When on, Enter inserts a newline and Ctrl+Enter sends; Shift+Enter always inserts a newline. Live-updating via `storage.onChanged`.

## [1.2.1] - 2026-06-03

### Features
- **Wide Mode** — toggle in Options → Appearance. Removes claude.ai's side margins so the conversation and input area span the full browser width. Applied via `body[data-ct-wide]` attribute; updates live when toggled (no page reload needed for already-open tabs if content script is active, otherwise reload applies it).

## [1.2.0] - 2026-06-03

### Features
- **Obsidian export format** — new "Obsidian" option in the format selector (popup, browse, bulk export). Exports standard Markdown with YAML frontmatter (`title`, `date`, `model`, `source`, `tags`) compatible with Obsidian's metadata panel. Available across all export paths: Export Current, Export All, and Browse page single and bulk exports.
- **Obsidian filename template** — configurable in Options → Export. Supports `{{date}}` (YYYY-MM-DD) and `{{title}}` tokens. Default: `{{date}}-{{title}}`.

## [1.1.0] - 2026-05-31

### Design
- Complete UI redesign across popup, browse, and settings — "Atelier" design system
- Warm-toned color palette (paper/surface/ink/accent CSS variables) with full dark mode via `data-theme="dark"`
- Fonts: Bricolage Grotesque (display), Hanken Grotesk (UI), JetBrains Mono (mono)
- Popup: 392px width, segmented format controls, toggle switches, artifact placement chips, accent top bar
- Browse: sidebar navigation rail, collapsible export options panel, segmented filter control, styled settings dropdown
- Settings: sidebar nav, sectioned panels, radio cards for model display, org ID helper callout
- Updated `popup-theme.js` to consistent `data-theme="dark"` convention (matches browse.js)

## [1.0.1] - 2026-05-30

### Design
- Redesigned app icon (Concept A) — clay gradient tile with cream speech bubble and teal export-arrow-into-tray glyph; replaces the original speech-bubble-plus-bar-chart mark. Reads clearly at 16px toolbar size.

## [1.1.0] - 2026-05-29

### Features
- **Counter integration** — Token counting, cache timer, and usage bars now built into the extension
  - Approximate token count for the current conversation with a mini progress bar against the 200k context limit
  - Cache timer countdown showing how long the conversation remains cached (cheaper to continue)
  - Session (5-hour) and weekly (7-day) usage bars with progress bars and reset countdowns
  - Live SSE `message_limit` updates for more accurate usage than Claude's rounded /usage page
  - Click usage bars to manually refresh
- Previously a separate extension ([Counter](https://github.com/pavan-kalyan-ai/claude-ai-chat-exporter/tree/main/claude-counter)), now fully integrated into ClawdKit

### Technical
- Added `counter/` directory with 7 files (constants, bridge-client, bridge, tokens, ui, main, styles)
- Added `vendor/o200k_base.js` tokenizer library (~2MB)
- Updated manifests, background scripts, and web_accessible_resources for both Chrome and Firefox
- Counter uses isolated `globalThis.ClaudeCounter` namespace and `.cc-*` CSS — no conflicts with exporter code

## [1.0.0] - 2026-05-26

Initial release of ClawdKit by Pavan Kalyan.

### Features
- Export individual conversations directly from Claude.ai in JSON, Markdown, or Plain Text formats
- Bulk export all or filtered conversations as a ZIP file
- Browse and search all conversations in a sortable, filterable table
- Branch-aware export — correctly handles multi-branch conversations
- Artifact export — extract code, documents, and other artifacts as separate files
- Flexible export options — include conversations, inline artifacts, or artifacts as separate files
- Organized ZIP archives for bulk exports with per-conversation subfolders
- User-uploaded file attachments included in exports (`attachments/` subfolder per chat)
- Metadata options — include or exclude timestamps, models, and other info
- Complete model information preserved and displayed for all conversations
- Smart model inference — automatically infers the correct model for conversations using the default model at the time
- Export project — export entire Claude.ai projects as structured workspace ZIPs
- Backup & Restore — export/import all extension data (snapshots, history, preferences)
- Track export timestamps per conversation with new/updated indicators
- Auto-detect organization ID from Claude.ai session
- Settings dropdown on browse page (theme, org ID, filters, test connection)
- Light/Dark mode toggle
- Chrome (Manifest V3) and Firefox (Manifest V2) support
