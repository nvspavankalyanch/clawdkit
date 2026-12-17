// Capture unhandled errors for diagnostics (sanitized, stored in chrome.storage.local)
if (typeof initErrorCapture === 'function') initErrorCapture('options');

// Load saved settings
document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.sync.get(['organizationId'], (result) => {
    if (result.organizationId) {
      document.getElementById('orgId').value = result.organizationId;
      showStatus('status', 'Organization ID loaded from saved settings', 'success');
      setTimeout(() => hideStatus('status'), 2000);
    }
  });
});

// Save settings
document.getElementById('saveBtn').addEventListener('click', () => {
  const orgId = document.getElementById('orgId').value.trim();
  
  if (!orgId) {
    showStatus('status', 'Please enter an Organization ID', 'error');
    return;
  }
  
  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(orgId)) {
    showStatus('status', 'Invalid Organization ID format. It should be a UUID like: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', 'error');
    return;
  }
  
  chrome.storage.sync.set({ organizationId: orgId }, () => {
    showStatus('status', 'Settings saved successfully!', 'success');
  });
});

// Test connection
document.getElementById('testBtn').addEventListener('click', async () => {
  const orgId = document.getElementById('orgId').value.trim();
  
  if (!orgId) {
    showStatus('testStatus', 'Please save an Organization ID first', 'error');
    return;
  }
  
  showStatus('testStatus', 'Testing connection...', 'success');
  
  try {
    const response = await fetch(`https://claude.ai/api/organizations/${orgId}/chat_conversations`, {
      credentials: 'include',
      headers: {
        'Accept': 'application/json',
      }
    });
    
    if (response.ok) {
      const data = await response.json();
      showStatus('testStatus', `Success! Found ${data.length} conversations.`, 'success');
    } else if (response.status === 401) {
      showStatus('testStatus', 'Not authenticated. Please make sure you are logged into claude.ai', 'error');
    } else if (response.status === 403) {
      showStatus('testStatus', 'Access denied. The Organization ID might be incorrect.', 'error');
    } else {
      showStatus('testStatus', `Connection failed with status: ${response.status}`, 'error');
    }
  } catch (error) {
    showStatus('testStatus', `Connection error: ${error.message}`, 'error');
  }
});

// Backup all extension data to a file (shared logic lives in utils.js)
document.getElementById('backupBtn').addEventListener('click', () => {
  backupExtensionData((success, message) => {
    showStatus('backupStatus', message, success ? 'success' : 'error');
  });
});

// Restore extension data from a backup file. Flow: click → mode-choice modal
// → file picker → import. The mode is held in pendingImportMode across the
// async file-picker boundary.
let pendingImportMode = null;

document.getElementById('restoreBtn').addEventListener('click', () => {
  showImportModeModal((mode) => {
    if (mode === null) return; // user cancelled the modal
    pendingImportMode = mode;
    document.getElementById('restoreFile').click();
  });
});

document.getElementById('restoreFile').addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = ''; // allow re-selecting the same file later
  const mode = pendingImportMode;
  pendingImportMode = null; // consume; never reuse a stale mode
  if (!file || !mode) return;
  importBackup(file, mode, (success, message) => {
    showStatus('backupStatus', message, success ? 'success' : 'error');
  });
});

// Date & Time format preferences (displayed in the browse view)
function loadDateTimeFormatPrefs() {
  chrome.storage.local.get(['dateFormat', 'timeFormat'], (result) => {
    document.getElementById('dateFormatSelect').value = result.dateFormat || 'mdy';
    document.getElementById('timeFormatSelect').value = result.timeFormat || '12h';
  });
}
loadDateTimeFormatPrefs();

document.getElementById('dateFormatSelect').addEventListener('change', (e) => {
  chrome.storage.local.set({ dateFormat: e.target.value }, () => {
    showStatus('dateTimeStatus', 'Date format saved. Reload the browse page to see the change.', 'success');
  });
});

document.getElementById('timeFormatSelect').addEventListener('change', (e) => {
  chrome.storage.local.set({ timeFormat: e.target.value }, () => {
    showStatus('dateTimeStatus', 'Time format saved. Reload the browse page to see the change.', 'success');
  });
});

// Ctrl+Enter to send toggle
function loadCtrlEnterPref() {
  chrome.storage.sync.get(['keyboardShortcuts'], (result) => {
    const ks = result.keyboardShortcuts || {};
    document.getElementById('ctrlEnterToggle').checked = ks.enterBehavior === 'ctrlEnter';
  });
}
loadCtrlEnterPref();

document.getElementById('ctrlEnterToggle').addEventListener('change', (e) => {
  const enterBehavior = e.target.checked ? 'ctrlEnter' : 'default';
  chrome.storage.sync.get(['keyboardShortcuts'], (result) => {
    const ks = Object.assign({}, result.keyboardShortcuts || {}, { enterBehavior });
    chrome.storage.sync.set({ keyboardShortcuts: ks }, () => {
      showStatus('keyboardStatus', e.target.checked
        ? 'Ctrl+Enter to send enabled. Takes effect immediately on open claude.ai tabs.'
        : 'Reverted to Enter to send (claude.ai default).', 'success');
      setTimeout(() => hideStatus('keyboardStatus'), 3500);
    });
  });
});

// Wide Mode toggle
function loadWideModePref() {
  chrome.storage.local.get(['wideMode'], (result) => {
    document.getElementById('wideModeToggle').checked = !!result.wideMode;
  });
}
loadWideModePref();

document.getElementById('wideModeToggle').addEventListener('change', (e) => {
  chrome.storage.local.set({ wideMode: e.target.checked }, () => {
    showStatus('appearanceStatus', e.target.checked ? 'Wide Mode on — reload any open Claude tabs to apply.' : 'Wide Mode off — reload any open Claude tabs to apply.', 'success');
    setTimeout(() => hideStatus('appearanceStatus'), 3000);
  });
});

// Obsidian filename template
// Live preview renders the template through the real obsidianFilename()
// (utils.js) so it can never drift from actual export behavior.
function updateObsidianFilenamePreview() {
  const previewEl = document.getElementById('obsidianFilenamePreview');
  if (!previewEl) return;
  const template = document.getElementById('obsidianFilenameTemplate').value;
  const sample = { name: 'My Conversation', created_at: new Date().toISOString() };
  previewEl.textContent = `Preview: ${obsidianFilename(sample, template)}`;
}

function loadObsidianFilenamePref() {
  chrome.storage.local.get(['obsidianFilenameTemplate'], (result) => {
    document.getElementById('obsidianFilenameTemplate').value = result.obsidianFilenameTemplate || '';
    updateObsidianFilenamePreview();
  });
}
loadObsidianFilenamePref();

document.getElementById('obsidianFilenameTemplate').addEventListener('input', updateObsidianFilenamePreview);

document.getElementById('obsidianFilenameTemplate').addEventListener('change', (e) => {
  chrome.storage.local.set({ obsidianFilenameTemplate: e.target.value.trim() }, () => {
    showStatus('exportSettingsStatus', 'Saved.', 'success');
    setTimeout(() => hideStatus('exportSettingsStatus'), 2000);
  });
});

// Library artifacts fetching & Docs export format
function loadLibraryArtifactPrefs() {
  const toggle = document.getElementById('fetchLibraryArtifactsToggle');
  const formatSelect = document.getElementById('docsExportFormatSelect');
  if (!toggle && !formatSelect) return;
  chrome.storage.local.get(['fetchLibraryArtifacts', 'docsExportFormat'], (result) => {
    const enabled = result.fetchLibraryArtifacts !== false;
    if (toggle) toggle.checked = enabled;
    if (formatSelect) {
      formatSelect.value = result.docsExportFormat || 'markdown';
      formatSelect.disabled = !enabled;
    }
  });
}
loadLibraryArtifactPrefs();

const fetchLibToggleEl = document.getElementById('fetchLibraryArtifactsToggle');
if (fetchLibToggleEl) {
  fetchLibToggleEl.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    const formatSelect = document.getElementById('docsExportFormatSelect');
    if (formatSelect) formatSelect.disabled = !enabled;
    chrome.storage.local.set({ fetchLibraryArtifacts: enabled }, () => {
      showStatus('exportSettingsStatus', 'Saved.', 'success');
      setTimeout(() => hideStatus('exportSettingsStatus'), 2000);
    });
  });
}

const docsFormatSelectEl = document.getElementById('docsExportFormatSelect');
if (docsFormatSelectEl) {
  docsFormatSelectEl.addEventListener('change', (e) => {
    chrome.storage.local.set({ docsExportFormat: e.target.value }, () => {
      showStatus('exportSettingsStatus', 'Saved.', 'success');
      setTimeout(() => hideStatus('exportSettingsStatus'), 2000);
    });
  });
}

// Memory export (Export All + project exports)
const includeMemoryToggleEl = document.getElementById('includeMemoryToggle');
if (includeMemoryToggleEl) {
  chrome.storage.local.get(['includeMemory'], (result) => {
    includeMemoryToggleEl.checked = result.includeMemory !== false;
  });
  includeMemoryToggleEl.addEventListener('change', (e) => {
    chrome.storage.local.set({ includeMemory: e.target.checked }, () => {
      showStatus('exportSettingsStatus', 'Saved.', 'success');
      setTimeout(() => hideStatus('exportSettingsStatus'), 2000);
    });
  });
}

// Claude Code sessions and Cowork projects (Export All)
const includeCodeSessionsToggleEl = document.getElementById('includeCodeSessionsToggle');
if (includeCodeSessionsToggleEl) {
  chrome.storage.local.get(['includeCodeSessions'], (result) => {
    includeCodeSessionsToggleEl.checked = result.includeCodeSessions !== false;
  });
  includeCodeSessionsToggleEl.addEventListener('change', (e) => {
    chrome.storage.local.set({ includeCodeSessions: e.target.checked }, () => {
      showStatus('exportSettingsStatus', 'Saved.', 'success');
      setTimeout(() => hideStatus('exportSettingsStatus'), 2000);
    });
  });
}

// "Like ClawdKit?" links: point the rate link at this browser's store listing.
// Using either link also counts as an answer, so the popup card won't ask again.
const rateExtensionLinkEl = document.getElementById('rateExtensionLink');
if (rateExtensionLinkEl && typeof feedbackStoreUrl === 'function') {
  const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension://');
  rateExtensionLinkEl.href = feedbackStoreUrl(chrome.runtime.id, isFirefox);
  if (isFirefox) rateExtensionLinkEl.textContent = 'rate it on Firefox Add-ons';
  else rateExtensionLinkEl.textContent = 'rate it on the Chrome Web Store';
}
for (const [id, action] of [['rateExtensionLink', 'rate'], ['starGithubLink', 'star']]) {
  const el = document.getElementById(id);
  if (!el || typeof nextFeedbackState !== 'function') continue;
  el.addEventListener('click', () => {
    chrome.storage.local.get([FEEDBACK_STATE_KEY], (r) => {
      chrome.storage.local.set({ [FEEDBACK_STATE_KEY]: nextFeedbackState(r[FEEDBACK_STATE_KEY], action) });
    });
  });
}

// Model display preference (browse view's Model column)
function loadModelDisplayPref() {
  chrome.storage.local.get(['modelDisplay'], (result) => {
    const value = result.modelDisplay === 'current' ? 'current' : 'original';
    const radio = document.querySelector(`input[name="modelDisplay"][value="${value}"]`);
    if (radio) radio.checked = true;
  });
}
loadModelDisplayPref();

document.querySelectorAll('input[name="modelDisplay"]').forEach((radio) => {
  radio.addEventListener('change', (e) => {
    chrome.storage.local.set({ modelDisplay: e.target.value }, () => {
      showStatus('modelDisplayStatus', 'Model display preference saved. Reload the browse page to see the change.', 'success');
    });
  });
});

// Contact & Diagnostics
document.getElementById('emailDevLink').addEventListener('click', (e) => {
  e.preventDefault();
  const version = chrome.runtime.getManifest().version;
  const subject = encodeURIComponent(`ClawdKit Bug Report — v${version}`);
  const body = encodeURIComponent('Describe the issue here. If this is a bug, please attach a diagnostics file generated from the Options page.\n\n');
  window.location.href = `mailto:nvspavankalyanch@gmail.com?subject=${subject}&body=${body}`;
});

document.getElementById('generateDiagnosticsLink').addEventListener('click', (e) => {
  e.preventDefault();
  generateDiagnostics((success, message) => {
    showStatus('contactStatus', message, success ? 'success' : 'error');
  });
});

// Helper functions
function showStatus(elementId, message, type) {
  const statusEl = document.getElementById(elementId);
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
}

function hideStatus(elementId) {
  const statusEl = document.getElementById(elementId);
  statusEl.className = 'status';
}
