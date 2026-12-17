// Helper function to format datetime in local time for filenames
function getLocalDateTimeString() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

// Helper function to escape HTML to prevent XSS
function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Safe alternative to innerHTML: parses html in an isolated document and moves nodes in
function setHTML(el, html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  el.replaceChildren(...Array.from(doc.body.childNodes));
}

async function downloadConversationFile(orgId, file) {
  let url;
  if (file.file_kind === 'image') {
    url = `https://claude.ai/api/${orgId}/files/${file.file_uuid}/preview`;
  } else if (file.file_kind === 'document') {
    url = `https://claude.ai/api/${orgId}/files/${file.file_uuid}/document_pdf`;
  } else {
    return null; // blob — no download endpoint
  }
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.arrayBuffer();
}

async function addConversationFilesToFolder(folder, orgId, convData, prefix = '') {
  const files = collectConversationFiles(convData);
  const blobItems = [];
  const usedNames = new Set();
  for (const file of files) {
    if (file.file_kind === 'blob') {
      const size = file.size_bytes ? `${(file.size_bytes / 1024).toFixed(1)} KB` : 'unknown size';
      blobItems.push(`- **${file.file_name || file.file_uuid}** (${size})`);
      continue;
    }
    let filename = file.file_name || file.file_uuid;
    if (usedNames.has(filename)) {
      const dot = filename.lastIndexOf('.');
      const base = dot > 0 ? filename.slice(0, dot) : filename;
      const ext  = dot > 0 ? filename.slice(dot)  : '';
      let i = 2;
      while (usedNames.has(`${base}_${i}${ext}`)) i++;
      filename = `${base}_${i}${ext}`;
    }
    usedNames.add(filename);
    try {
      const buffer = await downloadConversationFile(orgId, file);
      if (buffer) folder.file(`${prefix}${filename}`, buffer);
    } catch (e) {
      console.warn(`Failed to download file ${filename}:`, e);
    }
  }
  if (blobItems.length > 0) {
    folder.file(`${prefix}_unavailable_files.md`,
      `# Unavailable Files\n\nThese file types have no download endpoint in the Claude API:\n\n${blobItems.join('\n')}\n`);
  }
  return files.length;
}

// Theme management
function initTheme() {
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme) {
    document.documentElement.setAttribute('data-theme', savedTheme);
  } else {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
  }
}

function toggleTheme() {
  const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
  const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', newTheme);
  localStorage.setItem('theme', newTheme);
}

function getCurrentExportTheme() {
  const attrTheme = document.documentElement.getAttribute('data-theme');
  if (attrTheme === 'dark' || attrTheme === 'light') return attrTheme;
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme === 'dark' || savedTheme === 'light') return savedTheme;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// State management
let allConversations = [];
let filteredConversations = [];
let allProjects = [];
let projectsMap = {}; // Map project UUID to project name
let orgId = null;
let currentSort = 'updated_desc';
let sortStack = []; // Track multi-level sorting: [{field: 'name', direction: 'asc'}, ...]
let selectedConversations = new Set(); // Track selected conversation IDs
let lastCheckedIndex = null; // Track last checked checkbox for shift+click range selection
let exportTimestamps = {}; // Map conversation UUID to last export timestamp
let modelSnapshots = {}; // Map conversation UUID to { firstSeen, current, ... } captured by content.js
let statusFilter = 'all'; // 'all', 'new', 'exported', or 'projects' (search scope = project names)
let dateFormat = 'mdy'; // 'mdy' or 'dmy'
let timeFormat = '12h'; // '12h' or '24h'
let modelDisplay = 'original'; // 'original' (first-seen) or 'current'
const PDF_BROWSE_BULK_EXPORT_MESSAGE = 'PDF export works one conversation at a time. Use a row Export button, or choose another format for bulk export.';

// ─────────────────────────────────────────────────────────────────────────
// Folder organization state
// ─────────────────────────────────────────────────────────────────────────
let folderData = {};              // { [folderId]: { id, name, color, order, parentId } }
let conversationFolders = {};     // { [convUuid]: folderId }
let activeFolderId = null;        // null = no folder filter; '__unfiled__' = show unfiled

const FOLDER_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#6b7280'];

// ─────────────────────────────────────────────────────────────────────────
// Folder functions
// ─────────────────────────────────────────────────────────────────────────

async function loadFolderData() {
  return new Promise(resolve => {
    chrome.storage.local.get(['folders', 'conversationFolders'], r => {
      folderData = r.folders || {};
      conversationFolders = r.conversationFolders || {};
      resolve();
    });
  });
}

async function saveFolderData() {
  return new Promise(resolve => {
    chrome.storage.local.set({ folders: folderData, conversationFolders }, resolve);
  });
}

function getSortedFolders() {
  return Object.values(folderData).sort((a, b) => a.order - b.order);
}

function getFolderConversationCount(folderId) {
  if (folderId === '__unfiled__') {
    return allConversations.filter(c => !conversationFolders[c.uuid]).length;
  }
  return allConversations.filter(c => conversationFolders[c.uuid] === folderId).length;
}

async function createFolder(name, color) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const order = Object.keys(folderData).length;
  folderData[id] = { id, name: name.trim(), color, order, parentId: null };
  await saveFolderData();
  renderFoldersList();
  return folderData[id];
}

async function renameFolder(id, newName) {
  if (!folderData[id]) return;
  folderData[id].name = newName.trim();
  await saveFolderData();
  renderFoldersList();
}

async function deleteFolder(id) {
  if (!folderData[id]) return;
  // Unassign all conversations in this folder
  for (const uuid of Object.keys(conversationFolders)) {
    if (conversationFolders[uuid] === id) delete conversationFolders[uuid];
  }
  delete folderData[id];
  // Renumber orders
  getSortedFolders().forEach((f, i) => { folderData[f.id].order = i; });
  if (activeFolderId === id) {
    activeFolderId = null;
    setActiveNavItem(document.getElementById('nav-all'));
  }
  await saveFolderData();
  renderFoldersList();
  applyFiltersAndSort();
}

async function assignConversationToFolder(uuid, folderId) {
  if (folderId === '__unfiled__') {
    delete conversationFolders[uuid];
  } else {
    conversationFolders[uuid] = folderId;
  }
  await saveFolderData();
  renderFoldersList();
  displayConversations();
}

async function assignSelectedToFolder(folderId) {
  for (const uuid of selectedConversations) {
    if (folderId === '__unfiled__') {
      delete conversationFolders[uuid];
    } else {
      conversationFolders[uuid] = folderId;
    }
  }
  await saveFolderData();
  renderFoldersList();
  displayConversations();
  showToast(`Moved ${selectedConversations.size} conversation${selectedConversations.size !== 1 ? 's' : ''} to folder`);
}

async function reorderFolder(id, direction) {
  const sorted = getSortedFolders();
  const idx = sorted.findIndex(f => f.id === id);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= sorted.length) return;
  // Swap orders
  const tmp = sorted[idx].order;
  folderData[sorted[idx].id].order = sorted[swapIdx].order;
  folderData[sorted[swapIdx].id].order = tmp;
  await saveFolderData();
  renderFoldersList();
}

function renderFoldersList() {
  const list = document.getElementById('foldersList');
  if (!list) return;
  const sorted = getSortedFolders();

  let html = '';
  sorted.forEach(folder => {
    const count = getFolderConversationCount(folder.id);
    const isActive = activeFolderId === folder.id;
    html += `
      <div class="folder-item${isActive ? ' active' : ''}" data-id="${escapeHtml(folder.id)}" draggable="false">
        <span class="folder-dot" style="background:${escapeHtml(folder.color)}"></span>
        <span class="folder-name">${escapeHtml(folder.name)}</span>
        <span class="folder-count ct">${count || ''}</span>
        <div class="folder-actions">
          <button class="folder-up-btn" data-id="${escapeHtml(folder.id)}" title="Move up">↑</button>
          <button class="folder-dn-btn" data-id="${escapeHtml(folder.id)}" title="Move down">↓</button>
          <button class="folder-del-btn" data-id="${escapeHtml(folder.id)}" title="Delete folder">×</button>
        </div>
      </div>`;
  });

  // Unfiled virtual folder
  const unfiledCount = getFolderConversationCount('__unfiled__');
  const unfiledActive = activeFolderId === '__unfiled__';
  html += `
    <div class="folder-item folder-unfiled${unfiledActive ? ' active' : ''}" data-id="__unfiled__">
      <span class="folder-dot" style="background:#9ca3af"></span>
      <span class="folder-name">Unfiled</span>
      <span class="folder-count ct">${unfiledCount || ''}</span>
    </div>`;

  setHTML(list, html);

  // Wire up folder item clicks (filter)
  list.querySelectorAll('.folder-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('.folder-actions')) return; // ignore action buttons
      const fid = el.dataset.id;
      if (activeFolderId === fid) {
        activeFolderId = null;
        el.classList.remove('active');
        setActiveNavItem(document.getElementById('nav-all'));
      } else {
        activeFolderId = fid;
        setActiveNavItem(null); // deactivate nav items
        list.querySelectorAll('.folder-item').forEach(f => f.classList.remove('active'));
        el.classList.add('active');
      }
      applyFiltersAndSort();
    });

    // Drag-and-drop: folder items are drop targets for table rows
    el.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', e => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const uuid = e.dataTransfer.getData('text/plain');
      if (uuid) assignConversationToFolder(uuid, el.dataset.id);
    });
  });

  // Reorder buttons
  list.querySelectorAll('.folder-up-btn').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); reorderFolder(btn.dataset.id, 'up'); });
  });
  list.querySelectorAll('.folder-dn-btn').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); reorderFolder(btn.dataset.id, 'down'); });
  });

  // Delete buttons
  list.querySelectorAll('.folder-del-btn').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const f = folderData[btn.dataset.id];
      if (f && confirm(`Delete folder "${f.name}"? Conversations will not be deleted.`)) {
        deleteFolder(btn.dataset.id);
      }
    });
  });

  // Update folder assign dropdown if open
  renderFolderAssignDropdown();
}

function renderFolderAssignDropdown() {
  const dropdown = document.getElementById('folderAssignDropdown');
  if (!dropdown) return;
  const sorted = getSortedFolders();
  let html = '';
  sorted.forEach(f => {
    html += `<div class="folder-assign-option" data-id="${escapeHtml(f.id)}">
      <span class="folder-dot" style="background:${escapeHtml(f.color)}"></span>
      ${escapeHtml(f.name)}
    </div>`;
  });
  html += `<div class="folder-assign-option folder-assign-unfiled" data-id="__unfiled__">
    <span class="folder-dot" style="background:#9ca3af"></span>Unfiled (remove from folder)
  </div>`;
  setHTML(dropdown, html);
  dropdown.querySelectorAll('.folder-assign-option').forEach(opt => {
    opt.addEventListener('click', e => {
      e.stopPropagation();
      assignSelectedToFolder(opt.dataset.id);
      document.getElementById('folderAssignWrapper').classList.remove('open');
    });
  });
}

function showNewFolderInput() {
  const list = document.getElementById('foldersList');
  if (!list || list.querySelector('.folder-new-input-row')) return;

  let selectedColor = FOLDER_COLORS[0];
  const row = document.createElement('div');
  row.className = 'folder-new-input-row';
  setHTML(row, `
    <div class="folder-color-swatches">
      ${FOLDER_COLORS.map((c, i) => `<button class="folder-swatch${i === 0 ? ' selected' : ''}" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
    </div>
    <div class="folder-new-input-wrap">
      <input class="folder-new-input" type="text" placeholder="Folder name…" maxlength="40">
    </div>`);
  list.appendChild(row);

  const input = row.querySelector('.folder-new-input');
  input.focus();

  row.querySelectorAll('.folder-swatch').forEach(swatch => {
    swatch.addEventListener('click', e => {
      e.stopPropagation();
      row.querySelectorAll('.folder-swatch').forEach(s => s.classList.remove('selected'));
      swatch.classList.add('selected');
      selectedColor = swatch.dataset.color;
    });
  });

  async function confirmCreate() {
    const name = input.value.trim();
    if (name) await createFolder(name, selectedColor);
    else row.remove();
  }

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') confirmCreate();
    else if (e.key === 'Escape') row.remove();
  });
  input.addEventListener('blur', () => setTimeout(() => { if (row.parentNode) row.remove(); }, 150));
}

function setActiveNavItem(el) {
  document.querySelectorAll('.nav a').forEach(a => a.classList.remove('on'));
  if (el) el.classList.add('on');
}

// ─────────────────────────────────────────────────────────────────────────
// Full-text search state (IndexedDB-backed)
// ─────────────────────────────────────────────────────────────────────────
let searchContentMode = false;    // title-only vs title+message-content
let contentSearchResults = null;  // Map<uuid, snippet> when results are ready, null while loading
let _contentSearchTimer = null;   // debounce handle

// ─────────────────────────────────────────────────────────────────────────
// Full-text search — IndexedDB functions
// ─────────────────────────────────────────────────────────────────────────

function openSearchDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('clawdkit-fts', 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('conversations')) {
        db.createObjectStore('conversations', { keyPath: 'uuid' });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

function extractPlainText(data) {
  const branch = getCurrentBranch(data);
  const parts = [];
  for (const msg of branch) {
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'text' && block.text) parts.push(block.text.trim());
      }
    } else if (msg.text) {
      parts.push(msg.text.trim());
    }
  }
  return parts.join('\n\n');
}

async function indexConversationText(data) {
  if (!data || !data.uuid) return;
  const text = extractPlainText(data);
  if (!text) return;
  const db = await openSearchDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('conversations', 'readwrite');
    const store = tx.objectStore('conversations');
    const req = store.put({ uuid: data.uuid, textContent: text, indexedAt: new Date().toISOString() });
    req.onsuccess = () => resolve();
    req.onerror = (e) => reject(e.target.error);
  });
}

async function searchConversationIndex(term) {
  const results = new Map();
  if (!term) return results;
  const lowerTerm = term.toLowerCase();
  const db = await openSearchDB();
  return new Promise((resolve) => {
    const tx = db.transaction('conversations', 'readonly');
    const store = tx.objectStore('conversations');
    const req = store.openCursor();
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) { resolve(results); return; }
      const { uuid, textContent } = cursor.value;
      const lowerContent = textContent.toLowerCase();
      const idx = lowerContent.indexOf(lowerTerm);
      if (idx !== -1) {
        const start = Math.max(0, idx - 60);
        const end = Math.min(textContent.length, idx + lowerTerm.length + 60);
        const before = escapeHtml((start > 0 ? '…' : '') + textContent.slice(start, idx));
        const matched = escapeHtml(textContent.slice(idx, idx + lowerTerm.length));
        const after = escapeHtml(textContent.slice(idx + lowerTerm.length, end) + (end < textContent.length ? '…' : ''));
        results.set(uuid, `${before}<mark>${matched}</mark>${after}`);
      }
      cursor.continue();
    };
    req.onerror = () => resolve(results);
  });
}

async function getSearchIndexStats() {
  try {
    const db = await openSearchDB();
    return new Promise((resolve) => {
      const tx = db.transaction('conversations', 'readonly');
      const store = tx.objectStore('conversations');
      const req = store.count();
      req.onsuccess = () => resolve({ indexed: req.result });
      req.onerror = () => resolve({ indexed: 0 });
    });
  } catch (e) {
    return { indexed: 0 };
  }
}

function updateSearchIndexDisplay(count) {
  const statsEl = document.getElementById('searchIndexStats');
  if (statsEl) statsEl.textContent = `${count} conversation${count !== 1 ? 's' : ''} indexed`;
  const countEl = document.getElementById('searchIndexCount');
  if (countEl) countEl.textContent = count;
}

async function buildFullSearchIndex() {
  if (!orgId) { showToast('No org ID — open a claude.ai tab first', true); return; }
  const conversations = allConversations;
  if (!conversations.length) { showToast('No conversations loaded', true); return; }

  const progressModal = document.getElementById('progressModal');
  const progressBar = document.getElementById('progressBar');
  const progressText = document.getElementById('progressText');
  const progressStats = document.getElementById('progressStats');
  progressModal.style.display = 'block';
  progressText.textContent = 'Building search index…';
  progressBar.style.width = '0%';
  progressStats.textContent = '';

  let cancelled = false;
  const cancelBtn = document.getElementById('cancelExport');
  cancelBtn.onclick = () => { cancelled = true; progressModal.style.display = 'none'; showToast('Index build cancelled'); };

  let indexed = 0, failed = 0;
  for (let i = 0; i < conversations.length; i++) {
    if (cancelled) break;
    const conv = conversations[i];
    progressText.textContent = `Indexing: ${conv.name}`;
    progressBar.style.width = `${Math.round(((i + 1) / conversations.length) * 100)}%`;
    progressStats.textContent = `${i + 1} / ${conversations.length}`;
    try {
      const res = await fetch(
        `https://claude.ai/api/organizations/${orgId}/chat_conversations/${conv.uuid}?tree=True&rendering_mode=messages&render_all_tools=true`,
        { credentials: 'include', headers: { 'Accept': 'application/json' } }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      await indexConversationText(data);
      indexed++;
    } catch (_) {
      failed++;
    }
  }

  progressModal.style.display = 'none';
  if (!cancelled) {
    const stats = await getSearchIndexStats();
    updateSearchIndexDisplay(stats.indexed);
    showToast(`Search index: ${indexed} indexed${failed ? `, ${failed} failed` : ''}`);
    const term = document.getElementById('searchInput').value;
    if (searchContentMode && term) runContentSearch(term);
  }
}

async function runContentSearch(term) {
  clearTimeout(_contentSearchTimer);
  if (!term) {
    contentSearchResults = null;
    applyFiltersAndSort();
    return;
  }
  contentSearchResults = null; // triggers loading state in displayConversations
  applyFiltersAndSort();
  _contentSearchTimer = setTimeout(async () => {
    contentSearchResults = await searchConversationIndex(term);
    applyFiltersAndSort();
  }, 300);
}

// ─────────────────────────────────────────────────────────────────────────
// Bookmarks view
// ─────────────────────────────────────────────────────────────────────────

let bookmarksMode = false;

async function loadBookmarksFromStorage() {
  return new Promise(resolve => chrome.storage.local.get(['bookmarks'], r => resolve(Object.values(r.bookmarks || {}))));
}

async function deleteBookmark(id) {
  return new Promise(resolve => {
    chrome.storage.local.get(['bookmarks'], r => {
      const bms = r.bookmarks || {};
      delete bms[id];
      chrome.storage.local.set({ bookmarks: bms }, resolve);
    });
  });
}

function renderBookmarksView(bookmarks) {
  // Sort newest first
  bookmarks.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const bmCount = document.getElementById('nav-bm-count');
  if (bmCount) bmCount.textContent = bookmarks.length > 0 ? bookmarks.length : '';

  if (bookmarks.length === 0) {
    document.getElementById('tableContent').innerHTML =
      '<div style="padding:48px 32px;text-align:center;color:var(--ink-3);font-size:14px">' +
      '<div style="font-size:28px;margin-bottom:12px">☆</div>' +
      '<div style="font-weight:600;margin-bottom:6px">No bookmarks yet</div>' +
      '<div>Star any message on claude.ai to bookmark it.</div></div>';
    return;
  }

  const rows = bookmarks.map(bm => {
    const preview = escapeHtml((bm.messageText || '').slice(0, 140)) + (bm.messageText?.length > 140 ? '…' : '');
    const convName = escapeHtml(bm.conversationName || bm.conversationId);
    const sender = bm.sender === 'claude' ? 'Claude' : 'User';
    const date = bm.createdAt ? formatDate(new Date(bm.createdAt)) : '';
    const link = `https://claude.ai/chat/${encodeURIComponent(bm.conversationId)}`;
    return `<tr>
      <td><a href="${link}" target="_blank" class="conv-link">${convName}</a></td>
      <td class="bm-preview-cell">${preview}</td>
      <td>${sender}</td>
      <td>${escapeHtml(date)}</td>
      <td><button class="bm-del-btn" data-bm-id="${escapeHtml(bm.id)}" title="Remove bookmark">✕</button></td>
    </tr>`;
  }).join('');

  setHTML(document.getElementById('tableContent'), `
    <table class="conv-table">
      <thead><tr>
        <th>Conversation</th>
        <th>Message</th>
        <th>Sender</th>
        <th>Bookmarked</th>
        <th></th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`);

  document.querySelectorAll('.bm-del-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await deleteBookmark(btn.dataset.bmId);
      btn.closest('tr').remove();
      const remaining = document.querySelectorAll('.bm-del-btn').length;
      if (remaining === 0) renderBookmarksView([]);
      const bmCount = document.getElementById('nav-bm-count');
      if (bmCount) bmCount.textContent = remaining > 0 ? remaining : '';
    });
  });
}

async function showBookmarksView() {
  bookmarksMode = true;
  document.querySelector('.top h1').textContent = 'Bookmarks';
  const toolbar = document.getElementById('cvToolbar');
  const actions = document.querySelector('.top-actions');
  const expPanel = document.getElementById('exportOptionsPanel');
  if (toolbar) toolbar.style.display = 'none';
  if (actions) actions.style.display = 'none';
  if (expPanel) expPanel.classList.remove('show');

  document.querySelectorAll('.nav a').forEach(a => a.classList.remove('on'));
  document.getElementById('nav-bookmarks')?.classList.add('on');

  const bookmarks = await loadBookmarksFromStorage();
  renderBookmarksView(bookmarks);
}

function exitBookmarksMode() {
  if (!bookmarksMode) return;
  bookmarksMode = false;
  document.querySelector('.top h1').textContent = 'Conversations';
  const toolbar = document.getElementById('cvToolbar');
  const actions = document.querySelector('.top-actions');
  if (toolbar) toolbar.style.display = '';
  if (actions) actions.style.display = '';
}

// Export timestamp storage helpers
async function loadExportTimestamps() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['exportTimestamps'], (result) => {
      exportTimestamps = result.exportTimestamps || {};
      resolve();
    });
  });
}

// Model snapshots are written by content.js whenever the conversation list is
// fetched (see recordModelSnapshots). They preserve the original model even
// after a chat is bounced to a newer one on model retirement.
async function loadModelSnapshots() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['modelSnapshots'], (result) => {
      modelSnapshots = result.modelSnapshots || {};
      resolve();
    });
  });
}

// Resolve which model to show for a conversation. Honors the modelDisplay
// preference ('original' default, or 'current'). When the chat has been
// bounced (current differs from first-seen), `bounced` is true and the
// `*` marker shows the "other" model in its tooltip.
function getDisplayModel(conv) {
  const snap = modelSnapshots[conv.uuid];
  if (snap && snap.firstSeen) {
    const original = snap.firstSeen;
    const current = snap.current || snap.firstSeen;
    const bounced = !!snap.current && snap.current !== snap.firstSeen;
    const useCurrent = modelDisplay === 'current';
    return {
      model: useCurrent ? current : original,
      other: useCurrent ? original : current,
      otherLabel: useCurrent ? 'Originally' : 'Currently',
      bounced
    };
  }
  return { model: conv.model, other: conv.model, otherLabel: '', bounced: false };
}

async function saveExportTimestamp(conversationId) {
  exportTimestamps[conversationId] = new Date().toISOString();
  return new Promise((resolve) => {
    chrome.storage.local.set({ exportTimestamps }, resolve);
  });
}

async function saveExportTimestamps(conversationIds) {
  const now = new Date().toISOString();
  for (const id of conversationIds) {
    exportTimestamps[id] = now;
  }
  return new Promise((resolve) => {
    chrome.storage.local.set({ exportTimestamps }, resolve);
  });
}

async function loadDateTimePrefs() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['dateFormat', 'timeFormat'], (result) => {
      dateFormat = result.dateFormat || 'mdy';
      timeFormat = result.timeFormat || '12h';
      resolve();
    });
  });
}

async function loadModelDisplayPref() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['modelDisplay'], (result) => {
      modelDisplay = result.modelDisplay === 'current' ? 'current' : 'original';
      resolve();
    });
  });
}

function formatDate(dt) {
  const m = dt.getMonth() + 1;
  const d = dt.getDate();
  const y = dt.getFullYear();
  return dateFormat === 'dmy' ? `${d}/${m}/${y}` : `${m}/${d}/${y}`;
}

function formatTime(dt) {
  if (timeFormat === '24h') {
    return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
}

function isNewOrUpdated(conv) {
  const lastExport = exportTimestamps[conv.uuid];
  if (!lastExport) return true; // Never exported
  return new Date(conv.updated_at) > new Date(lastExport);
}

// When user navigates back to this page from the options page (bfcache hit),
// reload so changed preferences (model display, date/time format, etc.) take
// effect without a manual refresh.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) window.location.reload();
});

// Initialize on page load
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  // Wire up UI listeners (settings dropdown, filters, search, etc.) immediately
  // so the chrome stays interactive while orgId / conversations are still loading.
  setupEventListeners();
  const loadingStart = Date.now();
  await loadOrgId();
  await loadExportTimestamps();
  await loadModelSnapshots();
  await loadDateTimePrefs();
  await loadModelDisplayPref();
  await loadFolderData();
  renderFoldersList();
  // Initialise bookmark count badge
  chrome.storage.local.get(['bookmarks'], r => {
    const count = Object.keys(r.bookmarks || {}).length;
    const bmCount = document.getElementById('nav-bm-count');
    if (bmCount && count > 0) bmCount.textContent = count;
  });
  const elapsed = Date.now() - loadingStart;
  if (elapsed < 1000) await new Promise(r => setTimeout(r, 1000 - elapsed));
  const loadingText = document.getElementById('loadingText');
  if (loadingText) loadingText.textContent = 'Loading conversations...';
  await loadConversations();
});

// Load organization ID — auto-detect first, fall back to stored
async function loadOrgId() {
  // Try auto-detect via content script on a claude.ai tab
  try {
    const response = await sendMessageToClaudeTab('detectOrgId', {});
    if (response && response.success && response.orgId) {
      orgId = response.orgId;
      // Save for future use / fallback
      chrome.storage.sync.set({ organizationId: orgId });
      console.log('Auto-detected organization ID:', orgId);
      return;
    }
  } catch (e) {
    console.log('Auto-detect org ID failed, falling back to stored:', e);
  }

  // Fall back to stored org ID
  return new Promise((resolve) => {
    chrome.storage.sync.get(['organizationId'], (result) => {
      orgId = result.organizationId;
      if (!orgId) {
        showError('Organization ID not configured. Please open a claude.ai tab and reload this page, or configure it manually in the extension options.');
      }
      resolve();
    });
  });
}

// Helper function to find a claude.ai tab and send a message
function sendMessageToClaudeTab(action, data) {
  return new Promise((resolve, reject) => {
    // Find a claude.ai tab using callback
    chrome.tabs.query({ url: 'https://claude.ai/*' }, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      if (!tabs || tabs.length === 0) {
        reject(new Error('Please open a claude.ai tab first to use this feature'));
        return;
      }

      // Send message to the first claude.ai tab
      chrome.tabs.sendMessage(tabs[0].id, { action, ...data }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else if (response && response.success) {
          resolve(response);
        } else {
          reject(new Error(response?.error || 'Request failed'));
        }
      });
    });
  });
}

// Load projects from API via content script
async function loadProjects() {
  if (!orgId) return [];

  try {
    const response = await sendMessageToClaudeTab('loadProjects', { orgId });
    const projects = response.projects;
    console.log(`Loaded ${projects.length} projects:`, projects);

    // Store projects globally and build map
    allProjects = projects;
    projectsMap = {};
    projects.forEach(project => {
      const projectId = project.uuid || project.id;
      const projectName = project.name || project.title || 'Untitled Project';
      projectsMap[projectId] = projectName;
    });

    return projects;
  } catch (error) {
    console.warn('Error loading projects:', error);
    return [];
  }
}

// Load all conversations
async function loadConversations() {
  if (!orgId) return;

  try {
    // Load projects first
    const projects = await loadProjects();

    const response = await sendMessageToClaudeTab('loadConversations', { orgId });
    allConversations = response.conversations;
    console.log(`Loaded ${allConversations.length} conversations`);

    // Log first conversation to see structure
    if (allConversations.length > 0) {
      console.log('Sample conversation structure:', allConversations[0]);
    }

    // Infer models for conversations with null model
    allConversations = allConversations.map(conv => ({
      ...conv,
      model: inferModel(conv)
    }));

    // Apply initial sort and display
    applyFiltersAndSort();

    // Auto-select new/updated conversations so they're ready for bulk export
    autoSelectNewUpdated();

    // Enable Export Project button now that projects are loaded
    populateProjectDropdown();

  } catch (error) {
    console.error('Error loading conversations:', error);
    showError(`Failed to load conversations: ${error.message}`);
  }
}

// Get project name for a conversation
function getProjectName(conversation) {
  const projectId = conversation.project_uuid || conversation.project_id || conversation.projectUuid;
  if (!projectId) return '-';
  return projectsMap[projectId] || '-';
}

// Apply filters and sorting
function applyFiltersAndSort() {
  const searchTerm = document.getElementById('searchInput').value.toLowerCase();

  // Filter conversations
  filteredConversations = allConversations.filter(conv => {
    // 'projects' mode: search scope becomes the project name, status filters do not apply
    if (statusFilter === 'projects') {
      if (!searchTerm) return true;
      const projectName = getProjectName(conv);
      return projectName && projectName !== '-' && projectName.toLowerCase().includes(searchTerm);
    }

    const matchesSearch = !searchTerm ||
      conv.name.toLowerCase().includes(searchTerm) ||
      (conv.summary && conv.summary.toLowerCase().includes(searchTerm));

    // Status filter
    let matchesStatus = true;
    if (statusFilter === 'new') {
      matchesStatus = isNewOrUpdated(conv);
    } else if (statusFilter === 'exported') {
      matchesStatus = !isNewOrUpdated(conv);
    }

    // Content search filter (when IDB results are ready)
    let matchesContent = true;
    if (searchContentMode && searchTerm) {
      matchesContent = contentSearchResults !== null && contentSearchResults.has(conv.uuid);
    }

    // Folder filter
    let matchesFolder = true;
    if (activeFolderId !== null) {
      if (activeFolderId === '__unfiled__') {
        matchesFolder = !conversationFolders[conv.uuid];
      } else {
        matchesFolder = conversationFolders[conv.uuid] === activeFolderId;
      }
    }

    return matchesSearch && matchesStatus && matchesContent && matchesFolder;
  });

  // Sort conversations
  sortConversations();

  // Reset last checked index when list changes
  lastCheckedIndex = null;

  // Update display
  displayConversations();
  updateStats();
}

// Sort conversations based on current sort setting
function sortConversations() {
  // If sortStack is empty, use currentSort from dropdown
  if (sortStack.length === 0) {
    const [field, direction] = currentSort.split('_');
    sortStack = [{field, direction}];
  }

  filteredConversations.sort((a, b) => {
    // Try each sort criterion in order until we find a difference
    for (const {field, direction} of sortStack) {
      let aVal, bVal;

      switch (field) {
        case 'name':
          aVal = a.name.toLowerCase();
          bVal = b.name.toLowerCase();
          break;
        case 'project':
          aVal = getProjectName(a).toLowerCase();
          bVal = getProjectName(b).toLowerCase();
          break;
        case 'created':
          aVal = new Date(a.created_at);
          bVal = new Date(b.created_at);
          break;
        case 'updated':
          aVal = new Date(a.updated_at);
          bVal = new Date(b.updated_at);
          break;
        case 'model':
          aVal = formatModelName(getDisplayModel(a).model || '').toLowerCase();
          bVal = formatModelName(getDisplayModel(b).model || '').toLowerCase();
          break;
        default:
          continue;
      }

      let comparison = 0;
      if (aVal > bVal) comparison = 1;
      else if (aVal < bVal) comparison = -1;

      if (comparison !== 0) {
        return direction === 'asc' ? comparison : -comparison;
      }
    }
    return 0;
  });
}

// Handle column header click for sorting
function handleColumnSort(field) {
  const existingIndex = sortStack.findIndex(s => s.field === field);

  if (existingIndex === 0) {
    // Clicking primary sort: toggle direction
    sortStack[0].direction = sortStack[0].direction === 'asc' ? 'desc' : 'asc';
  } else if (existingIndex > 0) {
    // Clicking a secondary sort: move it to primary position
    const [sortCriterion] = sortStack.splice(existingIndex, 1);
    sortStack.unshift(sortCriterion);
  } else {
    // New sort: add to front with ascending direction
    sortStack.unshift({field, direction: 'asc'});
  }

  applyFiltersAndSort();
}

// Get sort indicator for a column
function getSortIndicator(field) {
  const sortIndex = sortStack.findIndex(s => s.field === field);

  // Only show indicator for the primary (most recent) sort
  if (sortIndex !== 0) return '';

  const {direction} = sortStack[sortIndex];
  const primaryArrow = direction === 'asc' ? '↑' : '↓';
  const secondaryArrow = direction === 'asc' ? '↓' : '↑';

  return ` <span class="sort-indicator">${primaryArrow}<sub>${secondaryArrow}</sub></span>`;
}

// Display conversations in table
function displayConversations() {
  exitBookmarksMode(); // restore normal view if coming from bookmarks
  const tableContent = document.getElementById('tableContent');
  const pdfBulkFormatSelected = isPdfBulkFormatSelected();

  if (pdfBulkFormatSelected) {
    selectedConversations.clear();
    lastCheckedIndex = null;
  }

  // Show spinner while IDB content search is in progress
  if (searchContentMode && contentSearchResults === null && document.getElementById('searchInput').value) {
    tableContent.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    return;
  }

  if (filteredConversations.length === 0) {
    tableContent.innerHTML = '<div class="no-results">No conversations found</div>';
    updateExportButtonText();
    return;
  }

  let html = `
    <table>
      <thead>
        <tr>
          <th class="sortable" data-sort="name">Name${getSortIndicator('name')}</th>
          <th class="sortable" data-sort="project">Project${getSortIndicator('project')}</th>
          <th class="sortable" data-sort="updated">Updated${getSortIndicator('updated')}</th>
          <th class="sortable" data-sort="created">Created${getSortIndicator('created')}</th>
          <th class="sortable" data-sort="model">Model${getSortIndicator('model')}</th>
          <th>Actions</th>
          <th class="checkbox-col">
            <input type="checkbox" id="selectAll" class="select-all-checkbox" ${!pdfBulkFormatSelected && selectedConversations.size > 0 ? 'checked' : ''} ${pdfBulkFormatSelected ? `disabled title="${escapeHtml(PDF_BROWSE_BULK_EXPORT_MESSAGE)}"` : ''}>
          </th>
        </tr>
      </thead>
      <tbody>
  `;
  
  filteredConversations.forEach((conv, index) => {
    const updatedDt = new Date(conv.updated_at);
    const createdDt = new Date(conv.created_at);
    const updatedDate = formatDate(updatedDt);
    const updatedTime = formatTime(updatedDt);
    const createdDate = formatDate(createdDt);
    const createdTime = formatTime(createdDt);
    const modelInfo = getDisplayModel(conv);
    const modelBadgeClass = getModelBadgeClass(modelInfo.model);
    const projectName = getProjectName(conv);

    const newUpdated = isNewOrUpdated(conv);
    const snippet = (searchContentMode && contentSearchResults) ? contentSearchResults.get(conv.uuid) : null;
    const convFolderId = conversationFolders[conv.uuid];
    const convFolder = convFolderId ? folderData[convFolderId] : null;
    html += `
      <tr data-id="${escapeHtml(conv.uuid)}" draggable="true">
        <td>
          <div class="conversation-name">
            ${newUpdated ? '<span class="new-dot" title="New or updated since last export"></span>' : ''}
            ${convFolder ? `<span class="folder-dot-sm" style="background:${escapeHtml(convFolder.color)}" title="Folder: ${escapeHtml(convFolder.name)}"></span>` : ''}
            <a href="https://claude.ai/chat/${escapeHtml(conv.uuid)}" target="_blank" title="${escapeHtml(conv.name)}">
              ${escapeHtml(conv.name)}
            </a>
            ${snippet ? `<div class="search-snippet">${snippet}</div>` : ''}
          </div>
        </td>
        <td>${escapeHtml(projectName)}</td>
        <td class="date">${escapeHtml(updatedDate)}<br><span class="time">${escapeHtml(updatedTime)}</span></td>
        <td class="date">${escapeHtml(createdDate)}<br><span class="time">${escapeHtml(createdTime)}</span></td>
        <td>
          ${modelInfo.bounced
            ? `<span class="model-cell" title="${modelInfo.otherLabel} ${escapeHtml(formatModelName(modelInfo.other))}"><span class="model-badge ${modelBadgeClass}">${escapeHtml(formatModelName(modelInfo.model))}</span><span class="model-bounced ${modelBadgeClass}">*</span></span>`
            : `<span class="model-badge ${modelBadgeClass}">${escapeHtml(formatModelName(modelInfo.model))}</span>`
          }
        </td>
        <td>
          <div class="actions">
            <button class="btn-small btn-export" data-id="${escapeHtml(conv.uuid)}" data-name="${escapeHtml(conv.name)}">
              Export
            </button>
          </div>
        </td>
        <td class="checkbox-col">
          <input type="checkbox" class="conversation-checkbox" data-id="${escapeHtml(conv.uuid)}" data-index="${index}" ${!pdfBulkFormatSelected && selectedConversations.has(conv.uuid) ? 'checked' : ''} ${pdfBulkFormatSelected ? `disabled title="${escapeHtml(PDF_BROWSE_BULK_EXPORT_MESSAGE)}"` : ''}>
        </td>
      </tr>
    `;
  });
  
  html += `
      </tbody>
    </table>
  `;

  setHTML(tableContent, html);

  // Drag-and-drop: table rows are drag sources for folder assignment
  document.querySelectorAll('tbody tr[data-id]').forEach(row => {
    row.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', row.dataset.id);
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
  });

  // Add export button listeners
  document.querySelectorAll('.btn-export').forEach(btn => {
    btn.addEventListener('click', (e) => {
      exportConversation(e.target.dataset.id, e.target.dataset.name);
    });
  });
  
  // Add checkbox listeners (use 'click' instead of 'change' to capture shift key)
  document.querySelectorAll('.conversation-checkbox').forEach(checkbox => {
    checkbox.addEventListener('click', handleCheckboxChange);
  });

  // Add select all checkbox listener
  const selectAllCheckbox = document.getElementById('selectAll');
  if (selectAllCheckbox) {
    selectAllCheckbox.addEventListener('click', handleSelectAll);
  }

  // Add sortable header click listeners
  document.querySelectorAll('.sortable').forEach(header => {
    header.addEventListener('click', () => {
      handleColumnSort(header.dataset.sort);
    });
  });

  syncPdfBulkExportState();
}

// Handle individual checkbox change
function handleCheckboxChange(e) {
  const checkbox = e.target;
  const conversationId = checkbox.dataset.id;
  const currentIndex = parseInt(checkbox.dataset.index);

  if (isPdfBulkFormatSelected()) {
    checkbox.checked = false;
    selectedConversations.delete(conversationId);
    syncPdfBulkExportState(true);
    return;
  }

  // Handle shift+click for range selection
  if (e.shiftKey && lastCheckedIndex !== null) {
    const start = Math.min(lastCheckedIndex, currentIndex);
    const end = Math.max(lastCheckedIndex, currentIndex);

    // Get all checkboxes and select/deselect the range
    const checkboxes = document.querySelectorAll('.conversation-checkbox');
    const isChecking = checkbox.checked;

    for (let i = start; i <= end; i++) {
      const cb = checkboxes[i];
      if (cb) {
        cb.checked = isChecking;
        const id = cb.dataset.id;
        if (isChecking) {
          selectedConversations.add(id);
        } else {
          selectedConversations.delete(id);
        }
      }
    }
  } else {
    // Normal single checkbox toggle
    if (checkbox.checked) {
      selectedConversations.add(conversationId);
    } else {
      selectedConversations.delete(conversationId);
    }
  }

  // Update last checked index
  lastCheckedIndex = currentIndex;

  updateExportButtonText();
  updateSelectAllCheckbox();
}

// Handle select all checkbox
function handleSelectAll(e) {
  if (isPdfBulkFormatSelected()) {
    e.target.checked = false;
    selectedConversations.clear();
    syncPdfBulkExportState(true);
    return;
  }

  const checkboxes = document.querySelectorAll('.conversation-checkbox');

  if (e.target.checked) {
    // Select all visible conversations
    checkboxes.forEach(checkbox => {
      checkbox.checked = true;
      selectedConversations.add(checkbox.dataset.id);
    });
  } else {
    // Deselect all
    checkboxes.forEach(checkbox => {
      checkbox.checked = false;
    });
    selectedConversations.clear();
  }

  // Reset last checked index when using select all
  lastCheckedIndex = null;

  updateExportButtonText();
}

// Update select all checkbox state
function updateSelectAllCheckbox() {
  const selectAllCheckbox = document.getElementById('selectAll');
  if (!selectAllCheckbox) return;

  if (isPdfBulkFormatSelected()) {
    selectAllCheckbox.checked = false;
    selectAllCheckbox.disabled = true;
    selectAllCheckbox.title = PDF_BROWSE_BULK_EXPORT_MESSAGE;
    return;
  }

  selectAllCheckbox.disabled = false;
  selectAllCheckbox.title = '';

  // Show header checkbox as checked when any conversations are selected
  selectAllCheckbox.checked = selectedConversations.size > 0;
}

// Update export button text based on selection
function updateExportButtonText() {
  const exportBtn = document.getElementById('exportAllBtn');
  if (!exportBtn) return;

  if (isPdfBulkFormatSelected()) {
    selectedConversations.clear();
    exportBtn.textContent = 'Export All';
    exportBtn.disabled = true;
    exportBtn.title = PDF_BROWSE_BULK_EXPORT_MESSAGE;
    return;
  }

  exportBtn.disabled = false;
  exportBtn.title = '';

  if (selectedConversations.size > 0) {
    exportBtn.textContent = `Export Selected (${selectedConversations.size})`;
  } else {
    exportBtn.textContent = 'Export All';
  }

  // Show "Move to folder" button when conversations are selected and folders exist
  const assignWrapper = document.getElementById('folderAssignWrapper');
  if (assignWrapper) {
    const hasFolders = Object.keys(folderData).length > 0;
    assignWrapper.style.display = (selectedConversations.size > 0 && hasFolders) ? 'flex' : 'none';
  }
}

function isPdfBulkFormatSelected() {
  const formatSelect = document.getElementById('exportFormat');
  return formatSelect && formatSelect.value === 'pdf';
}

function syncPdfBulkExportState(showMessage = false) {
  const pdfBulkFormatSelected = isPdfBulkFormatSelected();

  if (pdfBulkFormatSelected) {
    selectedConversations.clear();
    lastCheckedIndex = null;
  }

  document.querySelectorAll('.conversation-checkbox').forEach(checkbox => {
    checkbox.checked = !pdfBulkFormatSelected && selectedConversations.has(checkbox.dataset.id);
    checkbox.disabled = pdfBulkFormatSelected;
    checkbox.title = pdfBulkFormatSelected ? PDF_BROWSE_BULK_EXPORT_MESSAGE : '';
  });

  updateSelectAllCheckbox();
  updateExportButtonText();

  if (pdfBulkFormatSelected && showMessage) {
    showToast(PDF_BROWSE_BULK_EXPORT_MESSAGE, true);
  }
}

// Update statistics
function updateStats() {
  const stats = document.getElementById('stats');
  const newCount = allConversations.filter(c => isNewOrUpdated(c)).length;
  stats.textContent = `Showing ${filteredConversations.length} of ${allConversations.length} conversations (${newCount} new/updated)`;
}

// Auto-select new/updated conversations
function autoSelectNewUpdated() {
  selectedConversations.clear();
  filteredConversations.forEach(conv => {
    if (isNewOrUpdated(conv)) {
      selectedConversations.add(conv.uuid);
    }
  });
  displayConversations();
  updateExportButtonText();
}

// Export single conversation
async function exportConversation(conversationId, conversationName) {
  const format = document.getElementById('exportFormat').value;
  const includeChats = document.getElementById('includeChats').checked;
  const includeThinking = document.getElementById('includeThinking').checked;
  const includeMetadata = document.getElementById('includeMetadata').checked;
  const includeArtifacts = document.getElementById('includeArtifacts').checked;
  const extractArtifacts = document.getElementById('extractArtifacts').checked;
  const artifactFormat = document.getElementById('artifactFormat').value;
  const flattenArtifacts = document.getElementById('flattenArtifacts').checked;
  const fetchLibEl = document.getElementById('fetchLibraryArtifacts');
  const docsFmtEl = document.getElementById('docsExportFormat');
  const fetchLibraryArtifacts = fetchLibEl ? fetchLibEl.checked : true;
  const docsExportFormat = docsFmtEl ? docsFmtEl.value : 'markdown';

  // Tracked at function scope so the unified post-save toast can mention it
  let artifactCount = 0;

  try {
    showToast(`Exporting ${conversationName}...`);

    const response = await fetch(
      `https://claude.ai/api/organizations/${orgId}/chat_conversations/${conversationId}?tree=True&rendering_mode=messages&render_all_tools=true`,
      {
        credentials: 'include',
        headers: {
          'Accept': 'application/json',
        }
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to fetch conversation: ${response.status}`);
    }

    const data = await response.json();

    // Infer model if null
    data.model = inferModel(data);

    // Index for full-text search (fire-and-forget — never blocks export)
    indexConversationText(data).catch(() => {});

    // === PDF: render and download directly ===
    if (format === 'pdf') {
      const result = await exportConversationToPdf(data, conversationId, {
        includeArtifacts,
        includeThinking,
        filename: conversationName || data.name || conversationId,
        theme: getCurrentExportTheme()
      });
      await saveExportTimestamp(conversationId);
      showToast(`PDF ready: ${result.filename}`);
      displayConversations(); updateStats();
      return;
    }

    // Load Obsidian filename template (only used when format === 'obsidian')
    let obsidianTemplate = '';
    if (format === 'obsidian') {
      obsidianTemplate = await new Promise(resolve =>
        chrome.storage.local.get(['obsidianFilenameTemplate'], r => resolve(r.obsidianFilenameTemplate || ''))
      );
    }

    // Check if we need to extract artifacts to separate files
    if (extractArtifacts || flattenArtifacts) {
      let artifactFiles = extractArtifactFiles(data, artifactFormat);

      if (artifactFiles.length > 0 && typeof resolveLibraryArtifactsForConversation === 'function') {
        artifactFiles = await resolveLibraryArtifactsForConversation(orgId, data, artifactFiles, {
          fetchLibraryArtifacts,
          docsFormat: docsExportFormat,
        });
      }

      if (artifactFiles.length > 0) {
        artifactCount = artifactFiles.length;
        // Create a ZIP with artifacts (and optionally conversation)
        const zip = new JSZip();

        // Add conversation file only if includeChats is true
        if (includeChats !== false) {
          let conversationContent, conversationFilename;
          switch (format) {
            case 'markdown':
              conversationContent = convertToMarkdown(data, includeMetadata, conversationId, includeArtifacts, includeThinking);
              conversationFilename = `${conversationName || conversationId}.md`;
              break;
            case 'obsidian':
              conversationContent = convertToObsidian(data, conversationId, { includeArtifacts, includeThinking });
              conversationFilename = obsidianFilename(data, obsidianTemplate);
              break;
            case 'text':
              conversationContent = convertToText(data, includeMetadata, includeArtifacts, includeThinking);
              conversationFilename = `${conversationName || conversationId}.txt`;
              break;
            default:
              conversationContent = JSON.stringify(data, null, 2);
              conversationFilename = `${conversationName || conversationId}.json`;
          }

          // Flat export: add to Chats folder
          if (flattenArtifacts && !extractArtifacts) {
            const chatsFolder = zip.folder('Chats');
            chatsFolder.file(conversationFilename, conversationContent);
          } else {
            // Nested or no artifact extraction: add to root
            zip.file(conversationFilename, conversationContent);
          }
        }

        // Add artifact files
        // Nested: create artifacts subfolder
        if (extractArtifacts) {
          const artifactsFolder = includeChats !== false ? zip.folder('artifacts') : zip;
          for (const artifact of artifactFiles) {
            artifactsFolder.file(artifact.filename, artifact.content);
          }
        }

        // Flat: add artifacts with conversation name prefix to Artifacts folder
        if (flattenArtifacts && !extractArtifacts) {
          const artifactsFolder = zip.folder('Artifacts');
          for (const artifact of artifactFiles) {
            const filename = `${conversationName}_${artifact.filename.replace('/', '_')}`;
            artifactsFolder.file(filename, artifact.content);
          }
        }

        // Generate and download ZIP
        const blob = await zip.generateAsync({ type: 'blob' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${conversationName || conversationId}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        // Toast handled below after timestamp save
      } else {
        // No artifacts found, export normally
        let content, filename, type;
        switch (format) {
          case 'markdown':
            content = convertToMarkdown(data, includeMetadata, conversationId, includeArtifacts, includeThinking);
            filename = `${conversationName || conversationId}.md`;
            type = 'text/markdown';
            break;
          case 'obsidian':
            content = convertToObsidian(data, conversationId, { includeArtifacts, includeThinking });
            filename = obsidianFilename(data, obsidianTemplate);
            type = 'text/markdown';
            break;
          case 'text':
            content = convertToText(data, includeMetadata, includeArtifacts, includeThinking);
            filename = `${conversationName || conversationId}.txt`;
            type = 'text/plain';
            break;
          default:
            content = JSON.stringify(data, null, 2);
            filename = `${conversationName || conversationId}.json`;
            type = 'application/json';
        }
        downloadFile(content, filename, type);
      }
    } else {
      // Normal export without artifact extraction
      if (includeChats === false) {
        // If chats are disabled and we're not extracting artifacts, there's nothing to export
        showToast('Nothing to export. Enable "Chats" or "Artifacts nested".', true);
        return;
      } else {
        let content, filename, type;
        switch (format) {
          case 'markdown':
            content = convertToMarkdown(data, includeMetadata, conversationId, includeArtifacts, includeThinking);
            filename = `${conversationName || conversationId}.md`;
            type = 'text/markdown';
            break;
          case 'obsidian':
            content = convertToObsidian(data, conversationId, { includeArtifacts, includeThinking });
            filename = obsidianFilename(data, obsidianTemplate);
            type = 'text/markdown';
            break;
          case 'text':
            content = convertToText(data, includeMetadata, includeArtifacts, includeThinking);
            filename = `${conversationName || conversationId}.txt`;
            type = 'text/plain';
            break;
          default:
            content = JSON.stringify(data, null, 2);
            filename = `${conversationName || conversationId}.json`;
            type = 'application/json';
        }
        downloadFile(content, filename, type);
      }
    }

    // Record export timestamp and refresh display
    await saveExportTimestamp(conversationId);
    showToast(artifactCount > 0
      ? `Exported: ${conversationName} with ${artifactCount} artifact(s)`
      : `Exported: ${conversationName}`);
    displayConversations();
    updateStats();

  } catch (error) {
    console.error('Export error:', error);
    showToast(`Failed to export: ${error.message}`, true);
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Project Export — bundle a Claude.ai project into a Claude Code-ready workspace
// ─────────────────────────────────────────────────────────────────────────

function sanitizeFilename(name) {
  return (name || 'untitled').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'untitled';
}

function ensureExtension(filename, defaultExt = '.md') {
  if (!filename) return `untitled${defaultExt}`;
  return /\.[a-z0-9]{1,8}$/i.test(filename) ? filename : `${filename}${defaultExt}`;
}

// Append _2, _3 ... if filename already used; mutates the used set
function dedupeName(name, usedSet) {
  if (!usedSet.has(name)) { usedSet.add(name); return name; }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let i = 2;
  while (usedSet.has(`${base}_${i}${ext}`)) i++;
  const out = `${base}_${i}${ext}`;
  usedSet.add(out);
  return out;
}

async function fetchProjectDetail(projectId) {
  const res = await fetch(`https://claude.ai/api/organizations/${orgId}/projects/${projectId}`, {
    credentials: 'include', headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) throw new Error(`Project detail fetch failed: HTTP ${res.status}`);
  return res.json();
}

async function fetchProjectDocs(projectId) {
  const res = await fetch(`https://claude.ai/api/organizations/${orgId}/projects/${projectId}/docs`, {
    credentials: 'include', headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) return [];
  return res.json();
}

async function fetchProjectFiles(projectId) {
  const res = await fetch(`https://claude.ai/api/organizations/${orgId}/projects/${projectId}/files`, {
    credentials: 'include', headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) return [];
  return res.json();
}

// Fetch memory through the content script (same-origin on claude.ai) and write it
// into a ZIP folder. Respects the includeMemory option. Never throws.
async function addBrowseMemory(folder, opts = {}) {
  const enabled = await new Promise(resolve => chrome.storage.local.get(['includeMemory'], r => resolve(r.includeMemory !== false)));
  if (!enabled || typeof addMemoryToZipFolder !== 'function') return null;
  try {
    const res = await sendMessageToClaudeTab('fetchMemory', { orgId, projectUuid: opts.projectUuid || null });
    const built = buildMemoryExportFiles(res.data, { projectName: opts.projectName });
    if (opts.skipIfEmpty && built.isEmpty) return null;
    for (const f of built.files) folder.file(f.path, f.content);
    return built;
  } catch (e) {
    console.error('Memory export failed:', e);
    return null;
  }
}

// Fetch Claude Code sessions and Cowork projects through the content script and
// write them at the ZIP root. Respects the includeCodeSessions option. Never throws.
async function addBrowseCodeSessions(zip, opts = {}) {
  const enabled = await new Promise(resolve => chrome.storage.local.get(['includeCodeSessions'], r => resolve(r.includeCodeSessions !== false)));
  if (!enabled) return null;
  try {
    const res = await sendMessageToClaudeTab('fetchCodeSessions', { orgId, includeThinking: !!opts.includeThinking });
    const built = res.built || { files: [] };
    for (const f of built.files || []) zip.file(f.path, f.content);
    return built;
  } catch (e) {
    console.error('Session export failed:', e);
    return null;
  }
}

function buildClaudeMd(project, chats, knowledgeEntries, manifestFilename, artifactEntries, memory = null) {
  const lines = [];
  lines.push(`# Project Context: ${project.name || 'Untitled'}`);
  lines.push('');
  lines.push(`Exported from Claude.ai on ${new Date().toLocaleString()}.`);
  lines.push('');

  const promptTpl = (project.prompt_template || '').trim();
  if (promptTpl) {
    lines.push('## Custom Instructions');
    lines.push('');
    lines.push(promptTpl);
    lines.push('');
  }

  const desc = (project.description || '').trim();
  if (desc) {
    lines.push('## Description');
    lines.push('');
    lines.push(desc);
    lines.push('');
  }

  lines.push('## Conversations');
  lines.push('');
  if (chats.length === 0) {
    lines.push('_No conversations in this project._');
  } else {
    lines.push(`See \`@context/chats/\` for ${chats.length} conversation${chats.length === 1 ? '' : 's'} in this project.`);
  }
  lines.push('');

  if (knowledgeEntries.length > 0 || manifestFilename) {
    lines.push('## Knowledge Files');
    lines.push('');
    for (const entry of knowledgeEntries) {
      lines.push(`- @context/knowledge/${entry.savedFilename}`);
    }
    if (manifestFilename) {
      lines.push(`- @context/knowledge/${manifestFilename} _(binary uploads — metadata only; content not exported)_`);
    }
    lines.push('');
  }

  if (artifactEntries.length > 0) {
    lines.push('## Artifacts');
    lines.push('');
    for (const entry of artifactEntries) {
      lines.push(`- @context/artifacts/${entry.savedFilename}`);
    }
    lines.push('');
  }

  if (memory && !memory.isEmpty) {
    lines.push('## Project Memory');
    lines.push('');
    lines.push('What Claude remembers from this project\'s chats: @context/memory/README.md');
    lines.push('');
  }

  return lines.join('\n');
}

function buildFilesManifest(files) {
  const lines = [];
  lines.push('# Project Files (binary uploads)');
  lines.push('');
  lines.push('Claude.ai stores these uploads as binary blobs not exposed for direct download via the public API. Only metadata is captured below.');
  lines.push('');
  for (const f of files) {
    const name = f.file_name || f.name || '(unnamed)';
    const size = f.size_bytes != null ? `${f.size_bytes} bytes` : 'unknown size';
    const id = f.file_uuid || f.uuid || '';
    lines.push(`- **${name}** — ${size}${id ? ` — \`${id}\`` : ''}`);
  }
  lines.push('');
  return lines.join('\n');
}

async function exportProject(projectId, projectName) {
  const button = document.getElementById('exportProjectBtn');
  button.disabled = true;

  const progressModal = document.getElementById('progressModal');
  const progressBar = document.getElementById('progressBar');
  const progressText = document.getElementById('progressText');
  const progressStats = document.getElementById('progressStats');
  progressBar.style.width = '0%';
  progressStats.textContent = '';
  progressText.textContent = `Loading project "${projectName}"...`;
  progressModal.style.display = 'block';

  let cancelled = false;
  const cancelBtn = document.getElementById('cancelExport');
  cancelBtn.onclick = () => { cancelled = true; progressModal.style.display = 'none'; showToast('Project export cancelled', true); };

  try {
    const [project, docs, files] = await Promise.all([
      fetchProjectDetail(projectId),
      fetchProjectDocs(projectId),
      fetchProjectFiles(projectId),
    ]);
    if (cancelled) return;

    const projectChats = allConversations.filter(c => {
      const id = c.project_uuid || c.project_id || c.projectUuid;
      return id === projectId;
    });

    const safeProjectName = sanitizeFilename(project.name || projectName);
    const zip = new JSZip();
    const root = zip.folder(safeProjectName);
    const chatsFolder = root.folder('context').folder('chats');
    const artifactsFolder = root.folder('context').folder('artifacts');
    const knowledgeFolder = root.folder('context').folder('knowledge');

    // Write knowledge docs (parsed text)
    const knowledgeEntries = [];
    const knowledgeUsedNames = new Set();
    for (const doc of docs) {
      const baseName = ensureExtension(sanitizeFilename(doc.file_name || doc.uuid || 'doc'), '.md');
      const savedFilename = dedupeName(baseName, knowledgeUsedNames);
      knowledgeFolder.file(savedFilename, doc.content || '');
      knowledgeEntries.push({ savedFilename });
    }

    // Write binary files manifest (one file, one @-ref)
    let manifestFilename = null;
    if (Array.isArray(files) && files.length > 0) {
      manifestFilename = dedupeName('_files_manifest.md', knowledgeUsedNames);
      knowledgeFolder.file(manifestFilename, buildFilesManifest(files));
    }

    // Fetch each chat in batches, convert to markdown, extract artifacts
    progressText.textContent = `Exporting ${projectChats.length} conversation${projectChats.length === 1 ? '' : 's'}...`;
    const fetchLibEl = document.getElementById('fetchLibraryArtifacts');
    const docsFmtEl = document.getElementById('docsExportFormat');
    const fetchLibraryArtifacts = fetchLibEl ? fetchLibEl.checked : true;
    const docsExportFormat = docsFmtEl ? docsFmtEl.value : 'markdown';
    const libraryArtifactCache = new Map();
    const chatUsedNames = new Set();
    const chatFolderNames = new Set();
    const artifactUsedNames = new Set();
    const artifactEntries = [];
    const exportedChatIds = [];
    let processed = 0;
    const failedChats = [];

    const batchSize = 3;
    for (let i = 0; i < projectChats.length; i += batchSize) {
      if (cancelled) return;
      const batch = projectChats.slice(i, i + batchSize);
      await Promise.all(batch.map(async (conv) => {
        try {
          const res = await fetch(
            `https://claude.ai/api/organizations/${orgId}/chat_conversations/${conv.uuid}?tree=True&rendering_mode=messages&render_all_tools=true`,
            { credentials: 'include', headers: { 'Accept': 'application/json' } }
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          data.model = inferModel(data);

          const safeChatBase = sanitizeFilename(conv.name || conv.uuid);
          const chatFilename = dedupeName(`${safeChatBase}.md`, chatUsedNames);
          const chatSubfolderName = dedupeName(safeChatBase, chatFolderNames);
          const chatSubfolder = chatsFolder.folder(chatSubfolderName);
          chatSubfolder.file(chatFilename, convertToMarkdown(data, true, conv.uuid, false, true));

          let artifacts = extractArtifactFiles(data, 'original');
          if (artifacts.length > 0 && typeof resolveLibraryArtifactsForConversation === 'function') {
            artifacts = await resolveLibraryArtifactsForConversation(orgId, data, artifacts, {
              fetchLibraryArtifacts,
              docsFormat: docsExportFormat,
              cache: libraryArtifactCache,
            });
          }
          for (const a of artifacts) {
            const saved = dedupeName(`${safeChatBase}_${a.filename.replace('/', '_')}`, artifactUsedNames);
            artifactsFolder.file(saved, a.content);
            artifactEntries.push({ savedFilename: saved });
          }

          const { files: attFiles, manifest: attManifest } = extractAttachmentFiles(data);
          const attachmentsFolder = chatSubfolder.folder('attachments');
          for (const af of attFiles) attachmentsFolder.file(af.filename, af.content);
          if (attManifest) attachmentsFolder.file('_binary_uploads.md', attManifest);
          await addConversationFilesToFolder(attachmentsFolder, orgId, data);

          exportedChatIds.push(conv.uuid);
        } catch (e) {
          console.error(`Chat ${conv.uuid} failed:`, e);
          failedChats.push(conv.name || conv.uuid);
        }
      }));

      processed += batch.length;
      progressBar.style.width = `${Math.round((processed / Math.max(projectChats.length, 1)) * 100)}%`;
      progressStats.textContent = `${processed}/${projectChats.length} processed${failedChats.length ? ` (${failedChats.length} failed)` : ''}`;
      if (i + batchSize < projectChats.length && !cancelled) {
        await new Promise(r => setTimeout(r, 200));
      }
    }

    if (cancelled) return;

    progressText.textContent = 'Exporting project memory...';
    const memory = await addBrowseMemory(root.folder('context').folder('memory'), {
      projectUuid: projectId,
      projectName: project.name || projectName,
      skipIfEmpty: true,
    });
    if (cancelled) return;

    root.file('CLAUDE.md', buildClaudeMd(project, projectChats, knowledgeEntries, manifestFilename, artifactEntries, memory));

    progressText.textContent = 'Building ZIP...';
    const blob = await zip.generateAsync(
      { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
      (m) => { progressBar.style.width = `${Math.round(m.percent)}%`; }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `claude-project-${safeProjectName}-${getLocalDateTimeString()}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    progressModal.style.display = 'none';
    if (exportedChatIds.length > 0) await saveExportTimestamps(exportedChatIds);
    displayConversations();
    updateStats();

    if (failedChats.length > 0) {
      showToast(`Exported project (${exportedChatIds.length} chats, ${failedChats.length} failed).`);
    } else {
      showToast(`Exported project "${project.name || projectName}" — ${exportedChatIds.length} chats, ${knowledgeEntries.length} docs, ${artifactEntries.length} artifacts.`);
    }
  } catch (e) {
    console.error('Project export error:', e);
    progressModal.style.display = 'none';
    showToast(`Project export failed: ${e.message}`, true);
  } finally {
    button.disabled = false;
  }
}

function populateProjectDropdown() {
  const dropdown = document.getElementById('projectDropdown');
  const optionsContainer = document.getElementById('projectOptions');
  const button = document.getElementById('exportProjectBtn');
  if (!dropdown || !optionsContainer || !button) return;

  if (!allProjects || allProjects.length === 0) {
    optionsContainer.innerHTML = '<div class="project-dropdown-empty">No projects found</div>';
    button.disabled = true;
    return;
  }

  const counts = {};
  for (const conv of allConversations) {
    const pid = conv.project_uuid || conv.project_id || conv.projectUuid;
    if (pid) counts[pid] = (counts[pid] || 0) + 1;
  }

  const sorted = [...allProjects].sort((a, b) => {
    return (a.name || a.title || '').toLowerCase().localeCompare((b.name || b.title || '').toLowerCase());
  });

  setHTML(optionsContainer, sorted.map(p => {
    const pid = p.uuid || p.id;
    const pname = p.name || p.title || 'Untitled Project';
    const count = counts[pid] || 0;
    return `<div class="project-option" data-project-id="${escapeHtml(pid)}" data-project-name="${escapeHtml(pname)}">
      ${escapeHtml(pname)}
      <span class="project-meta">${count} conversation${count === 1 ? '' : 's'}</span>
    </div>`;
  }).join(''));

  optionsContainer.querySelectorAll('.project-option').forEach(opt => {
    opt.addEventListener('click', () => {
      dropdown.classList.remove('open');
      exportProject(opt.dataset.projectId, opt.dataset.projectName);
    });
  });

  button.disabled = false;
}

function filterProjectOptions(query) {
  const q = query.toLowerCase().trim();
  const options = document.querySelectorAll('#projectOptions .project-option');
  let visible = 0;
  options.forEach(opt => {
    const name = (opt.dataset.projectName || '').toLowerCase();
    const show = !q || name.includes(q);
    opt.style.display = show ? '' : 'none';
    if (show) visible++;
  });
  let noResults = document.getElementById('projectNoResults');
  if (visible === 0 && q) {
    if (!noResults) {
      noResults = document.createElement('div');
      noResults.id = 'projectNoResults';
      noResults.className = 'project-dropdown-empty';
      document.getElementById('projectOptions').appendChild(noResults);
    }
    noResults.textContent = `No projects match "${query}"`;
    noResults.style.display = '';
  } else if (noResults) {
    noResults.style.display = 'none';
  }
}

// Export all filtered conversations
async function exportAllFiltered() {
  const format = document.getElementById('exportFormat').value;
  const includeChats = document.getElementById('includeChats').checked;
  const includeThinking = document.getElementById('includeThinking').checked;
  const includeMetadata = document.getElementById('includeMetadata').checked;
  const includeArtifacts = document.getElementById('includeArtifacts').checked;
  const extractArtifacts = document.getElementById('extractArtifacts').checked;
  const artifactFormat = document.getElementById('artifactFormat').value;
  const flattenArtifacts = document.getElementById('flattenArtifacts').checked;
  const fetchLibEl = document.getElementById('fetchLibraryArtifacts');
  const docsFmtEl = document.getElementById('docsExportFormat');
  const fetchLibraryArtifacts = fetchLibEl ? fetchLibEl.checked : true;
  const docsExportFormat = docsFmtEl ? docsFmtEl.value : 'markdown';

  // PDF bulk export is not supported — check before disabling the button
  if (format === 'pdf') {
    showToast(PDF_BROWSE_BULK_EXPORT_MESSAGE, true);
    return;
  }

  // Load Obsidian filename template once (only used when format === 'obsidian')
  const obsidianTemplate = format === 'obsidian'
    ? await new Promise(resolve => chrome.storage.local.get(['obsidianFilenameTemplate'], r => resolve(r.obsidianFilenameTemplate || '')))
    : '';

  const button = document.getElementById('exportAllBtn');
  button.disabled = true;
  const originalButtonText = button.textContent;
  button.textContent = 'Preparing...';

  // Determine which conversations to export
  let conversationsToExport;
  if (selectedConversations.size > 0) {
    // Export ALL selected conversations, even ones currently hidden by the
    // filter — the checkbox is the user's explicit choice, the filter is just
    // a view. The "Export Selected (N)" button text already reflects the
    // full selection count, so users aren't surprised.
    conversationsToExport = allConversations.filter(conv => selectedConversations.has(conv.uuid));
  } else {
    // No explicit selection: export everything currently visible.
    conversationsToExport = filteredConversations;
  }

  // Single conversation: delegate to exportConversation so we skip the ZIP
  // when the output is a single file (artifact-extraction paths still ZIP there)
  if (conversationsToExport.length === 1) {
    const conv = conversationsToExport[0];
    const progressModal = document.getElementById('progressModal');
    const progressBar = document.getElementById('progressBar');
    const progressText = document.getElementById('progressText');
    const progressStats = document.getElementById('progressStats');
    progressModal.style.display = 'block';
    progressText.textContent = `Exporting ${conv.name}...`;
    progressBar.style.width = '0%';
    progressStats.textContent = '';
    try {
      await exportConversation(conv.uuid, conv.name);
      progressBar.style.width = '100%';
    } finally {
      progressModal.style.display = 'none';
      button.disabled = false;
      button.textContent = originalButtonText;
    }
    return;
  }

  // Show progress modal
  const progressModal = document.getElementById('progressModal');
  const progressBar = document.getElementById('progressBar');
  const progressText = document.getElementById('progressText');
  const progressStats = document.getElementById('progressStats');
  progressBar.style.width = '0%';
  progressStats.textContent = '';
  progressText.textContent = 'Preparing export...';
  progressModal.style.display = 'block';

  let cancelExport = false;
  const cancelButton = document.getElementById('cancelExport');
  cancelButton.onclick = () => {
    cancelExport = true;
    progressModal.style.display = 'none';
    showToast('Export cancelled', true);
  };

  try {
    // Create a new ZIP file
    const zip = new JSZip();
    const libraryArtifactCache = new Map();
    const total = conversationsToExport.length;
    let completed = 0;
    let failed = 0;
    let skipped = 0;
    const failedConversationIds = [];

    progressText.textContent = `Exporting ${total} conversations...`;

    // Process conversations in batches to avoid overwhelming the API
    const batchSize = 3; // Process 3 at a time
    for (let i = 0; i < total; i += batchSize) {
      if (cancelExport) break;

      const batch = conversationsToExport.slice(i, Math.min(i + batchSize, total));
      const promises = batch.map(async (conv) => {
        try {
          const response = await fetch(
            `https://claude.ai/api/organizations/${orgId}/chat_conversations/${conv.uuid}?tree=True&rendering_mode=messages&render_all_tools=true`,
            {
              credentials: 'include',
              headers: {
                'Accept': 'application/json',
              }
            }
          );
          
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          
          const data = await response.json();

          // Infer model if null
          data.model = inferModel(data);

          // Index for full-text search (fire-and-forget — never blocks export)
          indexConversationText(data).catch(() => {});

          // Extract artifacts first to check if this conversation should be included
          let artifactFiles = extractArtifactFiles(data, artifactFormat);

          // If chats are disabled and no artifacts, skip this conversation
          if (includeChats === false && artifactFiles.length === 0) {
            console.log(`Skipping ${conv.name} - no artifacts found (chats disabled)`);
            skipped++;
            return; // Skip this conversation in the promise
          }

          if ((extractArtifacts || flattenArtifacts) && artifactFiles.length > 0 && typeof resolveLibraryArtifactsForConversation === 'function') {
            artifactFiles = await resolveLibraryArtifactsForConversation(orgId, data, artifactFiles, {
              fetchLibraryArtifacts,
              docsFormat: docsExportFormat,
              cache: libraryArtifactCache,
            });
          }

          // Generate filename and content based on format
          let content, filename;
          const safeName = conv.name.replace(/[<>:"/\\|?*]/g, '_'); // Remove invalid filename characters

          switch (format) {
            case 'markdown':
              content = convertToMarkdown(data, includeMetadata, conv.uuid, includeArtifacts, includeThinking);
              filename = `${safeName}.md`;
              break;
            case 'obsidian':
              content = convertToObsidian(data, conv.uuid, { includeArtifacts, includeThinking });
              filename = obsidianFilename(data, obsidianTemplate);
              break;
            case 'text':
              content = convertToText(data, includeMetadata, includeArtifacts, includeThinking);
              filename = `${safeName}.txt`;
              break;
            default: // json
              content = JSON.stringify(data, null, 2);
              filename = `${safeName}.json`;
          }

          // Flat export: use Chats and Artifacts top-level folders
          if (flattenArtifacts && !extractArtifacts) {
            // Add chat file to Chats folder if chats are enabled
            if (includeChats !== false) {
              const chatsFolder = zip.folder('Chats');
              chatsFolder.file(filename, content);
            }

            // Add artifacts to Artifacts folder with conversation name prefix
            if (artifactFiles.length > 0) {
              const artifactsFolder = zip.folder('Artifacts');
              for (const artifact of artifactFiles) {
                const artifactFilename = `${safeName}_${artifact.filename.replace('/', '_')}`;
                artifactsFolder.file(artifactFilename, artifact.content);
              }
            }

            // Add uploaded files to Attachments folder with conversation name prefix
            const { files: attFiles, manifest: attManifest } = extractAttachmentFiles(data);
            const attachmentsFolder = zip.folder('Attachments');
            for (const af of attFiles) attachmentsFolder.file(`${safeName}_${af.filename}`, af.content);
            if (attManifest) attachmentsFolder.file(`${safeName}_binary_uploads.md`, attManifest);
            await addConversationFilesToFolder(attachmentsFolder, orgId, data, `${safeName}_`);
          }
          // Nested export: create per-conversation folders with artifacts subfolder
          else if (extractArtifacts) {
            const convFolder = zip.folder(safeName);

            // Add conversation file only if includeChats is true
            if (includeChats !== false) {
              convFolder.file(filename, content);
            }

            // Add artifact files in nested artifacts subfolder
            if (artifactFiles.length > 0) {
              const artifactsFolder = includeChats !== false ? convFolder.folder('artifacts') : convFolder;
              for (const artifact of artifactFiles) {
                artifactsFolder.file(artifact.filename, artifact.content);
              }
            }

            // Add pasted text attachments and uploaded files
            const { files: attFiles, manifest: attManifest } = extractAttachmentFiles(data);
            const attachmentsFolder = convFolder.folder('attachments');
            for (const af of attFiles) attachmentsFolder.file(af.filename, af.content);
            if (attManifest) attachmentsFolder.file('_binary_uploads.md', attManifest);
            await addConversationFilesToFolder(attachmentsFolder, orgId, data);
          } else {
            // No artifact extraction - per-chat subfolder
            const chatFolder = zip.folder(safeName);
            if (includeChats !== false) {
              chatFolder.file(filename, content);
            }

            // Add pasted text attachments and uploaded files
            const { files: attFiles, manifest: attManifest } = extractAttachmentFiles(data);
            const attachmentsFolder = chatFolder.folder('attachments');
            for (const af of attFiles) attachmentsFolder.file(af.filename, af.content);
            if (attManifest) attachmentsFolder.file('_binary_uploads.md', attManifest);
            await addConversationFilesToFolder(attachmentsFolder, orgId, data);
          }

          completed++;
          
        } catch (error) {
          console.error(`Failed to export ${conv.name}:`, error);
          failed++;
          failedConversationIds.push(conv.uuid);
        }
      });
      
      // Wait for batch to complete
      await Promise.all(promises);
      
      // Update progress
      const progress = Math.round((completed + failed + skipped) / total * 100);
      progressBar.style.width = `${progress}%`;
      progressStats.textContent = `${completed} succeeded, ${failed} failed out of ${total}`;
      
      // Small delay between batches
      if (i + batchSize < total && !cancelExport) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
    
    if (cancelExport) return;

    // Exporting every conversation counts as a full export, so add account memory too
    const isFullExport = selectedConversations.size === 0
      && filteredConversations.length === allConversations.length
      && includeChats !== false;
    if (isFullExport) {
      progressText.textContent = 'Exporting memory...';
      await addBrowseMemory(zip.folder('_memory'));
      progressText.textContent = 'Exporting Claude Code sessions and Cowork projects...';
      await addBrowseCodeSessions(zip, { includeThinking });
    }

    // Generate and download the ZIP file
    progressText.textContent = 'Creating ZIP file...';
    const blob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: {
        level: 6 // Medium compression
      }
    }, (metadata) => {
      // Update progress during ZIP creation
      const zipProgress = Math.round(metadata.percent);
      progressBar.style.width = `${zipProgress}%`;
    });
    
    // Download the ZIP file
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    // Format: claude-artifacts-20251031-143045.zip or claude-exports-20251031-143045.zip
    const datetime = getLocalDateTimeString();
    // Use 'claude-artifacts' when ONLY flat artifacts are exported
    const prefix = (flattenArtifacts && !extractArtifacts && includeChats === false) ? 'claude-artifacts' : 'claude-exports';
    a.download = `${prefix}-${datetime}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    progressModal.style.display = 'none';

    // Record export timestamps for successfully exported conversations
    const exportedIds = conversationsToExport
      .filter(conv => !failedConversationIds.includes(conv.uuid))
      .map(conv => conv.uuid);
    await saveExportTimestamps(exportedIds);
    displayConversations();
    updateStats();

    if (failed > 0) {
      showToast(`Exported ${completed} of ${total} conversations (${failed} failed).`);
    } else {
      showToast(`Successfully exported all ${completed} conversations!`);
    }
    
  } catch (error) {
    console.error('Export error:', error);
    progressModal.style.display = 'none';
    showToast(`Export failed: ${error.message}`, true);
  } finally {
    button.disabled = false;
    button.textContent = originalButtonText;
  }
}

// Conversion functions are now imported from utils.js
// Functions available: getCurrentBranch, convertToMarkdown, convertToText, downloadFile

// Show error message
function showError(message) {
  const tableContent = document.getElementById('tableContent');
  const errorDiv = document.createElement('div');
  errorDiv.className = 'error';
  errorDiv.textContent = message;
  tableContent.innerHTML = '';
  tableContent.appendChild(errorDiv);
}

// Show toast notification
function showToast(message, isError = false) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.style.background = isError ? '#d32f2f' : '#333';
  toast.classList.add('show');
  
  setTimeout(() => {
    toast.classList.remove('show');
  }, 3000);
}

// Setup event listeners
function setupEventListeners() {
  // Handle checkbox dependencies
  const includeChatsCheckbox = document.getElementById('includeChats');
  const includeThinkingCheckbox = document.getElementById('includeThinking');
  const includeMetadataCheckbox = document.getElementById('includeMetadata');
  const includeArtifactsCheckbox = document.getElementById('includeArtifacts');

  function updateCheckboxStates() {
    const chatsEnabled = includeChatsCheckbox.checked;

    // Disable thinking, metadata and inline artifacts when chats is unchecked
    includeThinkingCheckbox.disabled = !chatsEnabled;
    includeMetadataCheckbox.disabled = !chatsEnabled;
    includeArtifactsCheckbox.disabled = !chatsEnabled;

    // Optionally uncheck them when disabled
    if (!chatsEnabled) {
      includeThinkingCheckbox.checked = false;
      includeMetadataCheckbox.checked = false;
      includeArtifactsCheckbox.checked = false;
    }
  }

  includeChatsCheckbox.addEventListener('change', updateCheckboxStates);
  updateCheckboxStates(); // Initialize on load

  // Settings dropdown
  const settingsBtn = document.getElementById('settingsBtn');
  const settingsDropdown = document.getElementById('settingsDropdown');

  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsDropdown.classList.toggle('open');
    // Update org ID display when opening
    if (settingsDropdown.classList.contains('open')) {
      const orgDisplay = document.getElementById('orgIdDisplay');
      if (orgId) {
        orgDisplay.textContent = orgId.substring(0, 8) + '...';
        orgDisplay.title = orgId;
      } else {
        orgDisplay.textContent = 'Not set';
      }
      // Update theme label
      const theme = document.documentElement.getAttribute('data-theme') || 'dark';
      document.getElementById('themeLabel').textContent = theme === 'dark' ? 'Dark' : 'Light';
      // Update search index count
      getSearchIndexStats().then(s => updateSearchIndexDisplay(s.indexed)).catch(() => {});
    }
  });

  // Close dropdown when clicking outside
  document.addEventListener('click', () => {
    settingsDropdown.classList.remove('open');
  });
  settingsDropdown.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  // Theme toggle
  document.getElementById('themeToggle').addEventListener('click', () => {
    toggleTheme();
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    document.getElementById('themeLabel').textContent = theme === 'dark' ? 'Dark' : 'Light';
  });

  // Click org ID row to copy full ID to clipboard
  document.getElementById('settingsOrgId').addEventListener('click', async () => {
    if (!orgId) {
      showToast('No org ID set', true);
      return;
    }
    try {
      await navigator.clipboard.writeText(orgId);
      showToast('Org ID copied to clipboard');
    } catch (e) {
      showToast('Failed to copy org ID', true);
    }
    settingsDropdown.classList.remove('open');
  });

  // Edit org ID — open options in the same tab so the back button returns here
  document.getElementById('editOrgId').addEventListener('click', () => {
    window.location.href = chrome.runtime.getURL('options.html');
  });

  // Advanced Options — open options in the same tab so the back button returns here
  document.getElementById('advancedOptions').addEventListener('click', () => {
    window.location.href = chrome.runtime.getURL('options.html');
  });

  // Mark all as exported
  document.getElementById('markAllExported').addEventListener('click', async () => {
    const ids = allConversations.map(c => c.uuid);
    await saveExportTimestamps(ids);
    displayConversations();
    updateStats();
    settingsDropdown.classList.remove('open');
    showToast(`Marked ${ids.length} conversations as exported`);
  });

  // Mark all as new
  document.getElementById('markAllNew').addEventListener('click', async () => {
    exportTimestamps = {};
    await new Promise(resolve => chrome.storage.local.set({ exportTimestamps: {} }, resolve));
    selectedConversations.clear();
    autoSelectNewUpdated();
    updateStats();
    settingsDropdown.classList.remove('open');
    showToast('All conversations marked as new');
  });

  // Backup / Restore Database submenu — shared logic lives in utils.js
  document.getElementById('backupData').addEventListener('click', () => {
    backupExtensionData((success, message) => showToast(message, !success));
    settingsDropdown.classList.remove('open');
  });

  // Import flow: mode-choice modal → file picker → import.
  // pendingImportMode bridges the async file-picker boundary.
  let pendingImportMode = null;

  document.getElementById('restoreData').addEventListener('click', () => {
    settingsDropdown.classList.remove('open');
    showImportModeModal((mode) => {
      if (mode === null) return; // user cancelled
      pendingImportMode = mode;
      document.getElementById('restoreFileBrowse').click();
    });
  });

  document.getElementById('restoreFileBrowse').addEventListener('change', (event) => {
    const file = event.target.files[0];
    event.target.value = ''; // allow re-selecting the same file later
    const mode = pendingImportMode;
    pendingImportMode = null; // consume; never reuse a stale mode
    if (!file || !mode) return;
    importBackup(file, mode, (success, message) => showToast(message, !success));
  });

  // Search index settings item — click to launch full index build
  const buildSearchIndexItem = document.getElementById('buildSearchIndexItem');
  if (buildSearchIndexItem) {
    buildSearchIndexItem.addEventListener('click', () => {
      settingsDropdown.classList.remove('open');
      buildFullSearchIndex();
    });
  }

  // Search input
  const searchInput = document.getElementById('searchInput');
  searchInput.addEventListener('input', (e) => {
    const searchBox = document.getElementById('searchBox');
    if (e.target.value) {
      searchBox.classList.add('has-text');
    } else {
      searchBox.classList.remove('has-text');
    }
    if (searchContentMode) {
      runContentSearch(e.target.value);
    } else {
      applyFiltersAndSort();
    }
  });

  // Clear search
  document.getElementById('clearSearch').addEventListener('click', () => {
    document.getElementById('searchInput').value = '';
    document.getElementById('searchBox').classList.remove('has-text');
    contentSearchResults = null;
    applyFiltersAndSort();
  });

  // Content search mode toggle
  const searchModeBtn = document.getElementById('searchModeBtn');
  if (searchModeBtn) {
    searchModeBtn.addEventListener('click', () => {
      searchContentMode = !searchContentMode;
      searchModeBtn.classList.toggle('active', searchContentMode);
      const banner = document.getElementById('searchIndexBanner');
      if (banner) banner.style.display = searchContentMode ? 'flex' : 'none';
      searchInput.placeholder = searchContentMode ? 'Search conversation content…' : 'Search conversations…';
      contentSearchResults = null;
      const term = searchInput.value;
      if (searchContentMode && term) {
        runContentSearch(term);
      } else {
        applyFiltersAndSort();
      }
      // Refresh index stats when entering content mode
      if (searchContentMode) {
        getSearchIndexStats().then(s => updateSearchIndexDisplay(s.indexed)).catch(() => {});
      }
    });
  }

  // Build full search index button
  const buildIndexBtn = document.getElementById('buildIndexBtn');
  if (buildIndexBtn) {
    buildIndexBtn.addEventListener('click', () => buildFullSearchIndex());
  }

  // Filter dropdown
  const filterBtn = document.getElementById('filterBtn');
  const filterDropdown = document.getElementById('filterDropdown');

  filterBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    filterDropdown.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    filterDropdown.classList.remove('open');
  });
  filterDropdown.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  document.querySelectorAll('.filter-option').forEach(option => {
    option.addEventListener('click', () => {
      statusFilter = option.dataset.value;
      // Update selected state
      document.querySelectorAll('.filter-option').forEach(o => o.classList.remove('selected'));
      option.classList.add('selected');
      // Search bar placeholder reflects the active scope
      document.getElementById('searchInput').placeholder = statusFilter === 'projects'
        ? 'Search projects by name...'
        : 'Search conversations by name...';
      // Update button state
      filterBtn.classList.toggle('active', statusFilter !== 'all');
      filterDropdown.classList.remove('open');
      applyFiltersAndSort();
    });
  });

  // Set initial selected state
  document.querySelector('.filter-option[data-value="all"]').classList.add('selected');

  // Export all button
  document.getElementById('exportAllBtn').addEventListener('click', exportAllFiltered);

  const exportFormatSelect = document.getElementById('exportFormat');
  if (exportFormatSelect) {
    exportFormatSelect.addEventListener('change', () => {
      syncPdfBulkExportState(isPdfBulkFormatSelected());
    });
  }

  // Library artifact fetch & Docs format preferences (shared with popup & options)
  const fetchLibCheckbox = document.getElementById('fetchLibraryArtifacts');
  const docsFormatSelect = document.getElementById('docsExportFormat');
  if (fetchLibCheckbox || docsFormatSelect) {
    const syncDocsFmtDisabled = () => {
      if (fetchLibCheckbox && docsFormatSelect) {
        docsFormatSelect.disabled = !fetchLibCheckbox.checked;
      }
    };
    chrome.storage.local.get(['fetchLibraryArtifacts', 'docsExportFormat'], (res) => {
      if (fetchLibCheckbox) fetchLibCheckbox.checked = res.fetchLibraryArtifacts !== false;
      if (docsFormatSelect) docsFormatSelect.value = res.docsExportFormat || 'markdown';
      syncDocsFmtDisabled();
    });
    if (fetchLibCheckbox) {
      fetchLibCheckbox.addEventListener('change', () => {
        chrome.storage.local.set({ fetchLibraryArtifacts: fetchLibCheckbox.checked });
        syncDocsFmtDisabled();
      });
    }
    if (docsFormatSelect) {
      docsFormatSelect.addEventListener('change', () => {
        chrome.storage.local.set({ docsExportFormat: docsFormatSelect.value });
      });
    }
  }

  // Export Project dropdown
  const exportProjectBtn = document.getElementById('exportProjectBtn');
  const projectDropdown = document.getElementById('projectDropdown');
  if (exportProjectBtn && projectDropdown) {
    exportProjectBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (exportProjectBtn.disabled) return;
      populateProjectDropdown();
      projectDropdown.classList.toggle('open');
      if (projectDropdown.classList.contains('open')) {
        const si = document.getElementById('projectSearchInput');
        if (si) { si.value = ''; si.focus(); }
        filterProjectOptions('');
      }
    });
    document.addEventListener('click', () => {
      projectDropdown.classList.remove('open');
      const si = document.getElementById('projectSearchInput');
      if (si) si.value = '';
      filterProjectOptions('');
    });
    projectDropdown.addEventListener('click', (e) => e.stopPropagation());

    const projectSearchInput = document.getElementById('projectSearchInput');
    if (projectSearchInput) {
      projectSearchInput.addEventListener('input', () => filterProjectOptions(projectSearchInput.value));
      projectSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          projectDropdown.classList.remove('open');
          projectSearchInput.value = '';
          filterProjectOptions('');
        } else if (e.key === 'Enter') {
          const visible = [...document.querySelectorAll('#projectOptions .project-option')]
            .filter(o => o.style.display !== 'none');
          if (visible.length === 1) visible[0].click();
        }
      });
    }
  }

  // Populate dropdown once projects are loaded (enables button if projects exist)
  populateProjectDropdown();

  // Bookmarks nav item
  const navBookmarks = document.getElementById('nav-bookmarks');
  if (navBookmarks) {
    navBookmarks.addEventListener('click', e => {
      e.preventDefault();
      // Clear folder filter when switching to bookmarks view
      activeFolderId = null;
      renderFoldersList();
      showBookmarksView();
    });
  }

  // New folder button
  const newFolderBtn = document.getElementById('newFolderBtn');
  if (newFolderBtn) {
    newFolderBtn.addEventListener('click', e => {
      e.stopPropagation();
      showNewFolderInput();
    });
  }

  // Folder assign dropdown (bulk "Move to folder")
  const folderAssignWrapper = document.getElementById('folderAssignWrapper');
  const folderAssignBtn = document.getElementById('folderAssignBtn');
  const folderAssignDropdown = document.getElementById('folderAssignDropdown');
  if (folderAssignBtn) {
    folderAssignBtn.addEventListener('click', e => {
      e.stopPropagation();
      renderFolderAssignDropdown();
      folderAssignWrapper.classList.toggle('open');
    });
    folderAssignDropdown.addEventListener('click', e => e.stopPropagation());
    document.addEventListener('click', () => {
      if (folderAssignWrapper) folderAssignWrapper.classList.remove('open');
    });
  }

  // Clear folder filter when clicking the main nav items
  document.getElementById('nav-all').addEventListener('click', () => {
    activeFolderId = null;
    renderFoldersList();
  });
  document.getElementById('nav-exported').addEventListener('click', () => {
    activeFolderId = null;
    renderFoldersList();
  });

  // Refresh bookmark count badge when storage changes (e.g. starred from claude.ai tab)
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'bookmarks' in changes) {
      const count = Object.keys(changes.bookmarks.newValue || {}).length;
      const bmCount = document.getElementById('nav-bm-count');
      if (bmCount) bmCount.textContent = count > 0 ? count : '';
      if (bookmarksMode) {
        renderBookmarksView(Object.values(changes.bookmarks.newValue || {}));
      }
    }
  });
}
