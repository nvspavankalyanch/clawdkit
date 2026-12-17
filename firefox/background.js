// Handle extension installation
chrome.runtime.onInstalled.addListener(() => {
  console.log('ClawdKit installed');
});

// Inject content script into already-open Claude.ai tabs when extension is installed/updated
chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.query({ url: 'https://claude.ai/*' }, (tabs) => {
    tabs.forEach(tab => {
      const files = ['jszip.min.js', 'utils.js', 'artifact-fetch.js', 'content.js', 'vendor/o200k_base.js', 'counter/constants.js', 'counter/bridge-client.js', 'counter/tokens.js', 'counter/ui.js', 'counter/main.js'];
      // Clear injection guards first so updated scripts replace stale versions, then inject sequentially
      new Promise(resolve => {
        chrome.tabs.executeScript(tab.id, {
          code: 'window.claudeExporterContentScriptLoaded = false; if (window.ClaudeCounter) window.ClaudeCounter.__started = false;'
        }, () => resolve());
      }).then(() => files.reduce((promise, file) => {
        return promise.then(() => new Promise(resolve => {
          chrome.tabs.executeScript(tab.id, { file }, () => {
            if (chrome.runtime.lastError) {
              console.log('Could not inject', file, 'into tab', tab.id, chrome.runtime.lastError.message);
            }
            resolve();
          });
        }));
      }, Promise.resolve()));
    });
  });
});

// Handle messages from popup when content script might not be injected
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'ensureContentScript') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        const files = ['jszip.min.js', 'utils.js', 'artifact-fetch.js', 'content.js', 'vendor/o200k_base.js', 'counter/constants.js', 'counter/bridge-client.js', 'counter/tokens.js', 'counter/ui.js', 'counter/main.js'];
        // Inject sequentially; resolve/reject sendResponse when done or on first error
        files.reduce((promise, file) => {
          return promise.then(() => new Promise((resolve, reject) => {
            chrome.tabs.executeScript(tabs[0].id, { file }, () => {
              if (chrome.runtime.lastError) {
                reject(chrome.runtime.lastError);
              } else {
                resolve();
              }
            });
          }));
        }, Promise.resolve())
          .then(() => sendResponse({ success: true }))
          .catch(err => sendResponse({ success: false, error: err.message }));
      } else {
        sendResponse({ success: false, error: 'No active tab' });
      }
    });
    return true;
  }
});

// ---------------------------------------------------------------------------
// Export All progress
//
// Export All runs in the claude.ai tab (content.js), so it outlives the popup.
// The content script reports progress here; we keep it in storage for the
// popup (exportAllState) and show it on the toolbar badge. If the tab running
// it is closed or reloaded, the export dies with it, so we record that too.

const badgeApi = chrome.action || chrome.browserAction;

function exportBadgeFor(state) {
  if (!state) return { text: '' };
  if (state.status === 'running') {
    const total = Number(state.total) || 0;
    if (state.phase === 'chats' && total > 0) {
      return { text: `${Math.min(99, Math.floor((Number(state.current) || 0) / total * 100))}%`, color: '#d97757' };
    }
    return { text: '...', color: '#d97757' };
  }
  if (state.seen) return { text: '' };
  if (state.status === 'done') return { text: '\u2713', color: state.warnings ? '#d29922' : '#2ea043' };
  return { text: '!', color: '#da3633' };
}

function showExportBadge(state) {
  if (!badgeApi) return;
  const { text, color } = exportBadgeFor(state);
  try {
    badgeApi.setBadgeText({ text });
    if (text && color) badgeApi.setBadgeBackgroundColor({ color });
  } catch (e) {
    // badge is a nice-to-have
  }
}

chrome.runtime.onMessage.addListener((request, sender) => {
  if (request.action !== 'exportAllProgress' || !request.state) return;
  const state = {
    ...request.state,
    tabId: sender.tab ? sender.tab.id : null,
    updatedAt: new Date().toISOString(),
  };
  chrome.storage.local.set({ exportAllState: state });
});

// Badge follows the stored state (also when the popup marks a result as seen)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.exportAllState) showExportBadge(changes.exportAllState.newValue);
});

function stopExportForTab(tabId, message) {
  chrome.storage.local.get(['exportAllState'], ({ exportAllState: state }) => {
    if (!state || state.status !== 'running' || state.tabId !== tabId) return;
    const now = new Date().toISOString();
    chrome.storage.local.set({ exportAllState: { ...state, status: 'stopped', message, finishedAt: now, updatedAt: now } });
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  stopExportForTab(tabId, 'The claude.ai tab running it was closed, so nothing was downloaded. Start it again and keep that tab open until the ZIP downloads.');
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // A full reload or leaving claude.ai; in-app navigation doesn't reload the page
  if (changeInfo.status === 'loading') {
    stopExportForTab(tabId, 'The claude.ai tab running it was reloaded or left, so nothing was downloaded. Start it again and keep that tab open until the ZIP downloads.');
  }
});

// Remember when ClawdKit was first installed. The rate and star card in the
// popup waits a few days (for existing users the clock starts at this update).
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['installedAt'], (r) => {
    if (!r.installedAt) chrome.storage.local.set({ installedAt: new Date().toISOString() });
  });
});

// Uninstall feedback form: a page on the ClawdKit GitHub Pages site (docs/feedback.html)
// that saves answers through a Google Apps Script endpoint (tools/uninstall-feedback).
// The browser opens it after someone removes ClawdKit. The URL only carries the
// version, the browser and the extension ID: nothing about the user or their chats.
const UNINSTALL_FEEDBACK_URL = 'https://nvspavankalyanch.github.io/clawdkit/docs/feedback.html';

function setUninstallFeedbackUrl() {
  if (!chrome.runtime.setUninstallURL) return;
  if (!/^https:\/\/[\w.-]+\/[\w./-]+\.html$/.test(UNINSTALL_FEEDBACK_URL)) return;
  const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension://');
  const params = new URLSearchParams({
    v: chrome.runtime.getManifest().version,
    b: isFirefox ? 'firefox' : 'chrome',
    id: chrome.runtime.id,
  });
  try {
    const result = chrome.runtime.setUninstallURL(`${UNINSTALL_FEEDBACK_URL}?${params}`);
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (e) {
    // Not worth breaking the background script over
  }
}

setUninstallFeedbackUrl();
