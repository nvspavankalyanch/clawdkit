// Capture unhandled errors for diagnostics (sanitized, stored in chrome.storage.local)
if (typeof initErrorCapture === 'function') initErrorCapture('popup');

// Get organization ID from storage (fallback)
async function getStoredOrgId() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(['organizationId'], (result) => {
      resolve(result.organizationId);
    });
  });
}

// Auto-detect organization ID via content script, fall back to stored
async function getOrgId() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && tab.url.includes('claude.ai')) {
      const response = await new Promise((resolve) => {
        chrome.tabs.sendMessage(tab.id, { action: 'detectOrgId' }, (res) => {
          if (chrome.runtime.lastError) {
            resolve(null);
          } else {
            resolve(res);
          }
        });
      });
      if (response && response.success && response.orgId) {
        // Save for future use / fallback
        chrome.storage.sync.set({ organizationId: response.orgId });
        return response.orgId;
      }
    }
  } catch (e) {
    console.log('Auto-detect org ID failed, falling back to stored:', e);
  }
  // Fall back to stored org ID
  return getStoredOrgId();
}

document.addEventListener('DOMContentLoaded', async () => {
  // Pull the popup title + version from the manifest so the testing branch
  // shows "ClawdKit Beta" without a separate HTML edit.
  const manifest = chrome.runtime.getManifest();
  document.getElementById('header-title').textContent = manifest.name;
  document.getElementById('header-version').textContent = `v${manifest.version}`;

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
});

  // Get current conversation ID from URL
  async function getCurrentConversationId() {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const url = new URL(tab.url);
    const match = url.pathname.match(/\/chat\/([a-f0-9-]+)/);
    return match ? match[1] : null;
  }
  
  // Show status message
  function showStatus(message, type = 'info') {
    const statusEl = document.getElementById('status');
    statusEl.className = `status ${type}`;

    // Swap "Options" for a clickable link when the message points users to the options page
    if (type === 'error' && message.includes('Please set this value in Options.')) {
      statusEl.textContent = '';
      const _parts = message.split('Options.');
      statusEl.appendChild(document.createTextNode(_parts[0]));
      const _a = Object.assign(document.createElement('a'), { href: '#', id: 'statusOpenOptions', textContent: 'Options' });
      statusEl.appendChild(_a);
      statusEl.appendChild(document.createTextNode('.' + (_parts[1] || '')));
      document.getElementById('statusOpenOptions').addEventListener('click', (e) => {
        e.preventDefault();
        chrome.runtime.openOptionsPage();
      });
    } else if (type === 'error' && (message.includes('403') || message.includes('404'))) {
      // Legacy 403/404 hint
      statusEl.textContent = '';
      statusEl.appendChild(document.createTextNode(message));
      statusEl.appendChild(document.createElement('br'));
      statusEl.appendChild(document.createTextNode('Is your '));
      const _a = Object.assign(document.createElement('a'), { href: '#', id: 'statusOpenOptions', textContent: 'Organization ID' });
      statusEl.appendChild(_a);
      statusEl.appendChild(document.createTextNode(' correct?'));
      document.getElementById('statusOpenOptions').addEventListener('click', (e) => {
        e.preventDefault();
        chrome.runtime.openOptionsPage();
      });
    } else {
      statusEl.textContent = message;
    }

    if (type === 'success') {
      setTimeout(() => {
        statusEl.textContent = '';
        statusEl.className = '';
      }, 3000);
    }
  }
  
  // Export current conversation
document.getElementById('exportCurrent').addEventListener('click', async () => {
  const button = document.getElementById('exportCurrent');
  button.disabled = true;
  showStatus('Fetching conversation...', 'info');
  
  try {
    const orgId = await getOrgId();
    const conversationId = await getCurrentConversationId();
    
    if (!orgId) {
      throw new Error('Failed to obtain organization ID: Please set this value in Options.');
    }
    if (!conversationId) {
      throw new Error('Could not detect conversation ID. Make sure you are on a claude.ai conversation page.');
    }

    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    
    // Check if we're on claude.ai
    if (!tab.url.includes('claude.ai')) {
      throw new Error('Please navigate to a claude.ai conversation page first.');
    }
      
          chrome.tabs.sendMessage(tab.id, {
      action: 'exportConversation',
      conversationId,
      orgId,
      format: document.getElementById('format').value,
      includeChats: document.getElementById('includeChats').checked,
      includeThinking: document.getElementById('includeThinking').checked,
      includeMetadata: document.getElementById('includeMetadata').checked,
      includeArtifacts: document.getElementById('includeArtifacts').checked,
      extractArtifacts: document.getElementById('extractArtifacts').checked,
      artifactFormat: document.getElementById('artifactFormat').value,
      flattenArtifacts: document.getElementById('flattenArtifacts').checked,
      fetchLibraryArtifacts: document.getElementById('fetchLibraryArtifacts')?.checked !== false,
      docsExportFormat: document.getElementById('docsExportFormat')?.value || 'markdown'
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('Chrome runtime error:', chrome.runtime.lastError);
        showStatus(`Error: ${chrome.runtime.lastError.message}`, 'error');
        button.disabled = false;
        return;
      }
      
      if (response?.success) {
        showStatus('Conversation exported successfully!', 'success');
      } else {
        const errorMsg = response?.error || 'Export failed';
        console.error('Export failed:', errorMsg, response?.details);
        showStatus(errorMsg, 'error');
      }
      button.disabled = false;
    });
    } catch (error) {
      showStatus(error.message, 'error');
      button.disabled = false;
    }
  });
  
  // Browse conversations
  document.getElementById('browseConversations').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('browse.html') });
  });

  // Export All keeps running in the claude.ai tab after this popup closes.
  // background.js stores its progress (exportAllState); show it here, live,
  // and don't let a second click start a duplicate export.
  let exportAllStarting = false;

  function readExportAllState() {
    return new Promise(resolve => chrome.storage.local.get([EXPORT_ALL_STATE_KEY], r => resolve(r[EXPORT_ALL_STATE_KEY] || null)));
  }

  // A stored "running" state can outlive its tab (browser restart or crash).
  // Ask that tab; if it doesn't say it's still running, record it as stopped.
  async function confirmExportAllRunning(state) {
    if (!state || state.status !== 'running') return state;
    const alive = await new Promise(resolve => {
      if (typeof state.tabId !== 'number') return resolve(false);
      try {
        chrome.tabs.sendMessage(state.tabId, { action: 'exportAllStatus' }, (res) => {
          if (chrome.runtime.lastError) return resolve(false);
          resolve(!!(res && res.running));
        });
      } catch (e) {
        resolve(false);
      }
    });
    if (alive) return state;
    const now = new Date().toISOString();
    const stopped = { ...state, status: 'stopped', message: 'It is no longer running (its claude.ai tab was closed or reloaded, or the browser restarted), so nothing was downloaded.', finishedAt: now, updatedAt: now };
    chrome.storage.local.set({ [EXPORT_ALL_STATE_KEY]: stopped });
    return stopped;
  }

  function renderExportAllState(state) {
    const button = document.getElementById('exportAll');
    const info = typeof describeExportAllState === 'function' ? describeExportAllState(state) : null;
    if (info && info.running) {
      button.disabled = true;
      showStatus(info.text, 'info');
      return;
    }
    if (!exportAllStarting) button.disabled = false;
    if (info) showStatus(info.text, info.type);
    // Seeing a finished result in the popup clears the toolbar badge
    if (state && state.status !== 'running' && !state.seen) {
      chrome.storage.local.set({ [EXPORT_ALL_STATE_KEY]: { ...state, seen: true } });
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    renderExportAllState(await confirmExportAllRunning(await readExportAllState()));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[EXPORT_ALL_STATE_KEY]) renderExportAllState(changes[EXPORT_ALL_STATE_KEY].newValue);
    });
  });

  // Export all conversations
  document.getElementById('exportAll').addEventListener('click', async () => {
    const button = document.getElementById('exportAll');
    button.disabled = true;

    // Already running (maybe started before this popup was opened)?
    const current = await confirmExportAllRunning(await readExportAllState());
    if (current && current.status === 'running') {
      renderExportAllState(current);
      return;
    }

    exportAllStarting = true;
    showStatus('Fetching all conversations...', 'info');

    try {
      const orgId = await getOrgId();
      
          if (!orgId) {
      throw new Error('Failed to obtain organization ID: Please set this value in Options.');
      }

      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      
          chrome.tabs.sendMessage(tab.id, {
      action: 'exportAllConversations',
      orgId,
      format: document.getElementById('format').value,
      includeChats: document.getElementById('includeChats').checked,
      includeThinking: document.getElementById('includeThinking').checked,
      includeMetadata: document.getElementById('includeMetadata').checked,
      includeArtifacts: document.getElementById('includeArtifacts').checked,
      extractArtifacts: document.getElementById('extractArtifacts').checked,
      artifactFormat: document.getElementById('artifactFormat').value,
      flattenArtifacts: document.getElementById('flattenArtifacts').checked,
      fetchLibraryArtifacts: document.getElementById('fetchLibraryArtifacts')?.checked !== false,
      docsExportFormat: document.getElementById('docsExportFormat')?.value || 'markdown'
    }, (response) => {
      // Only runs if the popup is still open when the export ends
      exportAllStarting = false;
      if (chrome.runtime.lastError) {
        console.error('Chrome runtime error:', chrome.runtime.lastError);
        showStatus(`Error: ${chrome.runtime.lastError.message}`, 'error');
        button.disabled = false;
        return;
      }

      if (response?.success) {
        if (response.warnings) {
          showStatus(response.warnings, 'info');
        } else {
          showStatus(`Exported ${response.count} conversations! The ZIP is in your downloads.`, 'success');
        }
      } else {
        const errorMsg = response?.error || 'Export failed';
        console.error('Export failed:', errorMsg, response?.details);
        showStatus(errorMsg, 'error');
      }
      button.disabled = false;
    });
      showStatus('Export All started. You can close this popup: progress shows on the claude.ai page and on the toolbar icon. Keep that tab open until the ZIP downloads.', 'info');
    } catch (error) {
      exportAllStarting = false;
      showStatus(error.message, 'error');
      button.disabled = false;
    }
  });

// Rate / star card. Rules live in shouldShowFeedbackPrompt (utils.js): only for
// people who have used ClawdKit for a while, never during or right after a
// failed export, and it stops for good once they answer.
(function setupFeedbackCard() {
  if (typeof shouldShowFeedbackPrompt !== 'function') return;
  const card = document.getElementById('feedbackCard');
  if (!card) return;
  const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension://');
  const keys = [FEEDBACK_STATE_KEY, 'installedAt', 'exportTimestamps', EXPORT_ALL_STATE_KEY];

  const save = (action) => new Promise(resolve => {
    chrome.storage.local.get([FEEDBACK_STATE_KEY], (r) => {
      const next = nextFeedbackState(r[FEEDBACK_STATE_KEY], action);
      chrome.storage.local.set({ [FEEDBACK_STATE_KEY]: next }, resolve);
    });
  });

  const answer = (action, url) => {
    card.hidden = true;
    save(action);
    if (url) chrome.tabs.create({ url });
  };

  document.getElementById('feedbackRate').addEventListener('click', () => answer('rate', feedbackStoreUrl(chrome.runtime.id, isFirefox)));
  document.getElementById('feedbackStar').addEventListener('click', () => answer('star', GITHUB_REPO_URL));
  document.getElementById('feedbackLater').addEventListener('click', () => answer('later'));
  document.getElementById('feedbackNever').addEventListener('click', () => answer('never'));

  // Never compete with a running export for attention
  chrome.storage.onChanged.addListener((changes, area) => {
    const ex = area === 'local' && changes[EXPORT_ALL_STATE_KEY] && changes[EXPORT_ALL_STATE_KEY].newValue;
    if (ex && ex.status === 'running') card.hidden = true;
  });

  chrome.storage.local.get(keys, (r) => {
    const show = shouldShowFeedbackPrompt({
      feedback: r[FEEDBACK_STATE_KEY],
      installedAt: r.installedAt,
      exportedCount: Object.keys(r.exportTimestamps || {}).length,
      exportAllState: r[EXPORT_ALL_STATE_KEY],
    });
    if (!show) return;
    card.hidden = false;
    save('view');
  });
})();
