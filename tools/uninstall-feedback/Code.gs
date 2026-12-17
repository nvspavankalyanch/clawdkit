// ClawdKit uninstall feedback form (Google Apps Script web app)
//
// The extension opens this page when someone removes it
// (chrome.runtime.setUninstallURL). The URL only carries the extension
// version, the browser and the extension ID. Answers go to a Google Sheet
// owned by the script owner, created on the first submit (or by running setup).
//
// Deploy: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.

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

function doGet(e) {
  const p = (e && e.parameter) || {};
  const t = HtmlService.createTemplateFromFile('Index');
  // Only allow the characters these values can really contain
  t.version = /^[0-9.]{1,20}$/.test(p.v || '') ? p.v : '';
  t.browser = /^(chrome|firefox)$/.test(p.b || '') ? p.b : '';
  t.extId = /^[A-Za-z0-9{}@._-]{1,64}$/.test(p.id || '') ? p.id : '';
  t.meta = JSON.stringify({ version: t.version, browser: t.browser, extId: t.extId });
  t.reasons = REASONS;
  return t.evaluate()
    .setTitle('ClawdKit: help us improve')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Called from the page with google.script.run
function submitFeedback(form) {
  form = form || {};
  if (form.website) return { ok: true }; // honeypot filled in: a bot, drop it quietly
  const reasons = [].concat(form.reasons || []).filter(r => REASONS.indexOf(r) !== -1);
  const details = clean_(form.details, 3000, true);
  const email = clean_(form.email, 200);
  if (!reasons.length && !details) throw new Error('Pick a reason or write a few words first.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That email address doesn't look right.");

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
  return { ok: true };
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
