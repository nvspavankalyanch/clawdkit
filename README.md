<div align="center">

<img src="chrome/icon128.png" width="96" height="96" alt="ClawdKit logo" />

# ClawdKit

**Back up everything you've done on Claude.ai, not just your chats.**

Conversations, artifacts, Claude Docs, memory, Claude Code sessions and Cowork projects, exported in one click to Markdown, Obsidian, PDF, JSON or plain text. Plus a live token counter and usage bars right inside Claude.

<a href="https://chromewebstore.google.com/detail/mjilolfnjibhlfehnhdfggehjhppldph?utm_source=item-share-cb"><img src="https://img.shields.io/badge/Chrome-Add%20to%20Chrome-d97757?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Add to Chrome" /></a>
<a href="https://addons.mozilla.org/firefox/addon/%7B34bb82f0-c047-4c69-bee3-7109585e3948%7D/"><img src="https://img.shields.io/badge/Firefox-Add%20to%20Firefox-d97757?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Add to Firefox" /></a>

<a href="https://chromewebstore.google.com/detail/mjilolfnjibhlfehnhdfggehjhppldph?utm_source=item-share-cb"><img src="https://img.shields.io/chrome-web-store/rating/mjilolfnjibhlfehnhdfggehjhppldph?label=rating&color=3C7A57" alt="Chrome Web Store rating" /></a>
<a href="https://github.com/nvspavankalyanch/clawdkit/releases/latest"><img src="https://img.shields.io/github/v/release/nvspavankalyanch/clawdkit?color=C2603D" alt="Latest release" /></a>
<a href="LICENSE.md"><img src="https://img.shields.io/github/license/nvspavankalyanch/clawdkit?color=5B544B" alt="MIT license" /></a>

</div>

---

## Why ClawdKit

Most Claude exporters save the chat text and stop there. ClawdKit exports the rest of your Claude account too:

| | What you get |
|---|---|
| 💬 **Every conversation** | All chats, all projects, every branch, with extended thinking if you want it |
| 🧩 **Artifacts and Claude Docs** | Code and documents as real files, Claude Docs as Markdown, DOCX or PDF, and in-chat charts and diagrams |
| 🧠 **Memory** | Everything Claude remembers about you, plus your personal preferences, as readable Markdown |
| 👩‍💻 **Claude Code sessions** | Every session from claude.ai, the desktop app and VS Code: prompts, replies and tool calls |
| 🤝 **Cowork projects** | Project messages, threads, outputs and the agent's work log |
| 📊 **Live usage on claude.ai** | Token count, cache timer, and session and weekly usage bars with reset countdowns |

Export All runs in the claude.ai tab with a progress panel, so you can close the popup and keep working. Everything stays in your browser.

---

## Features

### Export
- **One click or everything at once**: export the open chat, a whole project, or your full account as one organized ZIP
- **Five formats**: Markdown, Obsidian (YAML frontmatter, custom filename template), PDF, JSON (full data with all branches) and plain text
- **Artifacts your way**: inline, nested in folders, or flat, as original files, Markdown, text or JSON
- **Branch-aware**: exports the branch you're looking at, or every branch in JSON
- **Smart model labels**: shows the model each chat used, and infers it for older chats that used the default
- **Stop and save**: stop a long Export All and still download what's done

### Browse and organize
- **Browse page**: every conversation in one searchable, sortable table, filtered by model, project or date
- **Full-text search**: search inside messages, not just titles
- **Folders**: color-coded folders, drag and drop to file chats
- **Bookmarks**: star any message on claude.ai and find it again later
- **New and updated**: see which chats changed since your last export

### On claude.ai
- **Token counter and cache timer** next to the conversation title
- **Usage bars** for your session (5 hour) and weekly limits, with reset countdowns
- **Continue from here**: copy a conversation up to any reply as Markdown, to pick it up in a new chat
- **Wide mode**, **keyboard shortcuts**, and an optional **Ctrl+Enter to send**

---

## Install

- **Chrome, Edge, Brave and other Chromium browsers**: [Chrome Web Store](https://chromewebstore.google.com/detail/mjilolfnjibhlfehnhdfggehjhppldph?utm_source=item-share-cb)
- **Firefox**: [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/%7B34bb82f0-c047-4c69-bee3-7109585e3948%7D/)
- **Manual install or from source**: see [docs/INSTALL.md](docs/INSTALL.md)

---

## Usage

#### Token counter and usage bars
They appear on claude.ai automatically. Click the usage bars to refresh them. All numbers come from Claude's own API, and the token count is an estimate.

#### Export the current conversation
1. Open a conversation on claude.ai
2. Click the ClawdKit icon
3. Pick a format and options
4. Click **Export current conversation**

#### Export everything
1. Click the ClawdKit icon on a claude.ai tab
2. Click **Export all conversations**
3. Watch progress in the panel at the bottom right of the page. You can close the popup
4. A ZIP downloads with your chats, plus memory, Claude Code sessions and Cowork projects (each can be turned off in Options)

#### Browse, search and bulk export
1. Click the ClawdKit icon, then **Browse conversations**
2. Search, filter, sort, file chats into folders, or select some
3. Export one chat, the selection, or everything that matches your filters

---

## Export formats

| Format | Best for |
|---|---|
| **Markdown** | Reading, sharing, notes apps |
| **Obsidian** | Obsidian vaults: YAML frontmatter (title, date, model, source, tags) and your own filename template |
| **PDF** | Printing or archiving a chat exactly as it looks |
| **JSON** | Complete data with every branch and message version, for scripts and backups |
| **Plain text** | Pasting into other tools, using `User:` and `Claude:` prefixes |

Markdown, Obsidian, PDF and plain text export the branch you're viewing. JSON keeps all branches.

---

## Troubleshooting

#### "Failed to obtain organization ID"
- ClawdKit detects your organization automatically. Make sure you're signed in to Claude.ai and have a claude.ai tab open
- If detection fails, set it on the Options page: [docs/INSTALL.md](docs/INSTALL.md#configuration)
- The format is `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`

#### "Not authenticated" error
- Make sure you're signed in to Claude.ai, then refresh the claude.ai page

#### Export fails for some conversations
- Some very old conversations use different data structures
- The ZIP includes a summary file listing any chats that failed
- The browser console shows the specific error

#### Content Security Policy errors
- Update to the latest version, or reload the extension from `chrome://extensions/`

**For browser-specific issues**, see [docs/INSTALL.md](docs/INSTALL.md#Troubleshooting)

---

## Known limitations

- Conversations are fetched in small batches to stay within Claude's rate limits, so a large Export All can take a few minutes
- A VPN can make Claude's API return a 403 error
- Claude's API only reports a conversation's current model, so if a chat switched models partway, the original model can't be recovered
- Some newer artifact types are exported as links rather than full content

---

## Privacy

- **Runs in your browser**: exports are built on your device and saved straight to your downloads
- **No servers, no tracking**: ClawdKit doesn't send your data anywhere, and has no analytics or ads
- **Uses your existing session**: no extra sign-in, no API keys
- **Open source**: read every line before you install

When you uninstall, a short optional feedback form opens. Read the full [privacy policy](https://nvspavankalyanch.github.io/clawdkit/docs/privacy-policy.html).

---

## Contributing

Bug reports, feature ideas and pull requests are welcome in [Issues](https://github.com/nvspavankalyanch/clawdkit/issues).

If ClawdKit saved you time, a ⭐ on this repo helps other people find it.

---

<div align="center">
<sub>
Independent project. Not affiliated with, endorsed by, or sponsored by Anthropic PBC. Anthropic, Claude,
</sub>
<br />
<sub>
and related marks belong to their respective owners.
</sub>
</div>
