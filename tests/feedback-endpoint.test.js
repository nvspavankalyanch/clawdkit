import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(__dirname, '..');
const codeSrc = fs.readFileSync(path.join(root, 'tools/uninstall-feedback/Code.gs'), 'utf8');

// Run Code.gs against small fakes of the Apps Script services it uses
function loadScript() {
  const rows = [];
  const cache = new Map();
  const props = new Map();
  const sheet = {
    appendRow: (r) => rows.push(r),
    setFrozenRows() {}, setColumnWidth() {},
    getRange: () => ({ setFontWeight() {} }),
  };
  const ss = { getId: () => 'sheet-1', getSheets: () => [sheet], getUrl: () => 'https://docs.google.com/x' };
  const ctx = {
    SpreadsheetApp: { create: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) || null, setProperty: (k, v) => props.set(k, v) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache.get(k) || null, put: (k, v) => cache.set(k, v) }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    Logger: { log() {} },
    Date, JSON, Math, Number, String,
  };
  vm.runInNewContext(codeSrc, ctx);
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text);
  return { ctx, rows, post };
}

describe('feedback endpoint (Code.gs)', () => {
  let s;
  beforeEach(() => { s = loadScript(); });

  it('saves a valid answer as one row with a header row first', () => {
    const res = s.post({ reasons: ['Other', 'Not a real reason'], details: 'Line one\r\nLine two', email: 'a@b.co', version: '1.8.3', browser: 'chrome' });
    expect(res).toEqual({ ok: true });
    expect(s.rows[0]).toEqual(['Time', 'Version', 'Browser', 'Reasons', 'Details', 'Email']);
    const [, version, browser, reasons, details, email] = s.rows[1];
    expect([version, browser, reasons, details, email]).toEqual(['1.8.3', 'chrome', 'Other', 'Line one\nLine two', 'a@b.co']);
  });

  it('drops values that are not what the extension sends', () => {
    s.post({ reasons: ['Other'], version: '<script>', browser: 'safari' });
    expect(s.rows[1].slice(1, 3)).toEqual(['', '']);
  });

  it('stops answers from running as spreadsheet formulas', () => {
    s.post({ details: '=IMPORTXML("http://x","//a")' });
    expect(s.rows[1][4]).toBe('\'=IMPORTXML("http://x","//a")');
  });

  it('rejects empty answers, bad emails and junk bodies with a readable error', () => {
    expect(s.post({})).toEqual({ ok: false, error: 'Pick a reason or write a few words first.' });
    expect(s.post({ details: 'hi', email: 'nope' }).ok).toBe(false);
    expect(s.post('not json')).toEqual({ ok: false, error: 'Could not read the form.' });
    expect(s.rows).toHaveLength(0);
  });

  it('quietly ignores bots that fill the hidden field', () => {
    expect(s.post({ details: 'spam', website: 'http://spam' })).toEqual({ ok: true });
    expect(s.rows).toHaveLength(0);
  });

  it('slows down floods of submissions', () => {
    for (let i = 0; i < 30; i++) expect(s.post({ details: 'hi ' + i }).ok).toBe(true);
    expect(s.post({ details: 'one too many' }).ok).toBe(false);
  });

  it('answers a plain GET with a health check', () => {
    expect(JSON.parse(s.ctx.doGet().text)).toEqual({ ok: true, service: 'ClawdKit feedback endpoint' });
  });
});

describe('feedback page (docs/feedback.html)', () => {
  const html = fs.readFileSync(path.join(root, 'docs/feedback.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'docs/feedback.js'), 'utf8');

  it('offers exactly the reasons the endpoint accepts', () => {
    const pageReasons = [...html.matchAll(/name="reasons" value="([^"]+)"/g)].map(m => m[1]);
    const scriptReasons = [...codeSrc.match(/const REASONS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    expect(pageReasons).toEqual(scriptReasons);
  });

  it('posts to the same Apps Script deployment the extension used before', () => {
    const endpoint = js.match(/ENDPOINT = '([^']+)'/)[1];
    expect(endpoint).toMatch(/^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/);
  });
});
