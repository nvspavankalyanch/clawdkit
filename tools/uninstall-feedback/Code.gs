// ClawdKit uninstall feedback endpoint (Google Apps Script web app)
//
// The form itself lives on GitHub Pages (docs/feedback.html + docs/feedback.js).
// It POSTs a JSON body here and this script appends one row to a private
// Google Sheet owned by the script owner (created on first use, or by setup).
//
// Deploy: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
// To update without changing the URL: Deploy > Manage deployments > Edit > Version: New version.

const SHEET_ID_PROP = 'FEEDBACK_SHEET_ID';
const HEADERS = ['Time', 'Version', 'Browser', 'Reasons', 'Details', 'Email'];
const REASONS = [
  'An export failed or the output was wrong',
  'A feature I need is missing',
  'It was hard to use or confusing',
  'It slowed down claude.ai',
  'I only needed it once',
  'I found a different tool',
  'Privacy or security worries',
  'Other',
];
const MAX_PER_MINUTE = 30; // across everyone, a cheap brake on spam

// Health check, so opening the URL in a browser shows something sensible
function doGet() {
  return json_({ ok: true, service: 'ClawdKit feedback endpoint' });
}

// The GitHub Pages form sends JSON as text/plain (a simple request, no preflight)
function doPost(e) {
  try {
    const body = (e && e.postData && e.postData.contents) || '';
    if (body.length > 20000) throw new Error('That message is too long.');
    let form;
    try { form = JSON.parse(body); } catch (err) { throw new Error('Could not read the form.'); }
    submitFeedback_(form);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function submitFeedback_(form) {
  form = form || {};
  if (form.website) return; // honeypot filled in: a bot, drop it quietly
  const reasons = [].concat(form.reasons || []).filter(r => REASONS.indexOf(r) !== -1);
  const details = clean_(form.details, 3000, true);
  const email = clean_(form.email, 200);
  if (!reasons.length && !details) throw new Error('Pick a reason or write a few words first.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That email address doesn't look right.");
  rateLimit_();

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([
      new Date(),
      cell_(/^[0-9.]{1,20}$/.test(form.version || '') ? form.version : ''),
      cell_(/^(chrome|firefox)$/.test(form.browser || '') ? form.browser : ''),
      cell_(reasons.join(', ')),
      cell_(details),
      cell_(email),
    ]);
  } finally {
    lock.releaseLock();
  }
}

function rateLimit_() {
  const cache = CacheService.getScriptCache();
  const key = 'rate_' + Math.floor(Date.now() / 60000);
  const count = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(count), 120);
  if (count > MAX_PER_MINUTE) throw new Error('Lots of feedback is arriving right now. Please try again in a minute.');
}

// Run once from the editor to create the sheet and see its link in the log
function setup() {
  Logger.log('Feedback sheet: ' + sheet_().getParent().getUrl());
}

function sheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(SHEET_ID_PROP);
  let ss = null;
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('ClawdKit uninstall feedback');
    props.setProperty(SHEET_ID_PROP, ss.getId());
    const sh = ss.getSheets()[0];
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sh.setColumnWidth(4, 320);
    sh.setColumnWidth(5, 480);
  }
  return ss.getSheets()[0];
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// Trim, cap the length and strip control characters (keeps line breaks when asked)
function clean_(v, max, keepLines) {
  let s = String(v == null ? '' : v);
  s = keepLines ? s.replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ')
                : s.replace(/[\x00-\x1f\x7f]/g, ' ');
  return s.trim().slice(0, max);
}

// Stop answers like "=IMPORTXML(...)" from running as spreadsheet formulas
function cell_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
