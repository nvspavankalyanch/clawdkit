import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(__dirname, '..');

// A chrome object where every API is a harmless no-op, except the few
// runtime calls the uninstall code reads.
function fakeChrome({ isFirefox, version, id, setUninstallURL }) {
  const noop = () => new Proxy(function () {}, {
    get: (t, k) => (k === 'then' ? undefined : noop()),
    apply: () => undefined,
  });
  const runtime = new Proxy({
    id,
    getURL: (p) => (isFirefox ? 'moz-extension://abc/' : 'chrome-extension://abc/') + p,
    getManifest: () => ({ version }),
    setUninstallURL,
  }, { get: (t, k) => (k in t ? t[k] : noop()) });
  return new Proxy({ runtime }, { get: (t, k) => (k in t ? t[k] : noop()) });
}

function runBackground(browser, opts) {
  const calls = [];
  const chrome = fakeChrome({ ...opts, setUninstallURL: (url) => { calls.push(url); return Promise.resolve(); } });
  const src = fs.readFileSync(path.join(root, browser, 'background.js'), 'utf8');
  vm.runInNewContext(src, { chrome, console: { log() {}, warn() {}, error() {} }, URLSearchParams, setTimeout, Date, Promise });
  return { calls, src };
}

describe('uninstall feedback URL', () => {
  it('Chrome sets the form URL with version, browser and extension ID only', () => {
    const { calls, src } = runBackground('chrome', { isFirefox: false, version: '1.8.3', id: 'abcdefghijklmnopabcdefghijklmnop' });
    const base = src.match(/UNINSTALL_FEEDBACK_URL = '([^']+)'/)[1];
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]);
    expect(url.origin + url.pathname).toBe(base);
    expect(Object.fromEntries(url.searchParams)).toEqual({ v: '1.8.3', b: 'chrome', id: 'abcdefghijklmnopabcdefghijklmnop' });
    expect(calls[0].length).toBeLessThan(1023); // Chrome's limit for the uninstall URL
  });

  it('Firefox sets the same form with its add-on ID', () => {
    const { calls } = runBackground('firefox', { isFirefox: true, version: '1.8.3', id: '{34bb82f0-c047-4c69-bee3-7109585e3948}' });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]);
    expect(url.searchParams.get('b')).toBe('firefox');
    expect(url.searchParams.get('id')).toBe('{34bb82f0-c047-4c69-bee3-7109585e3948}');
  });

  it('both browsers point at the feedback page on GitHub Pages', () => {
    const grab = (b) => fs.readFileSync(path.join(root, b, 'background.js'), 'utf8').match(/UNINSTALL_FEEDBACK_URL = '([^']+)'/)[1];
    expect(grab('firefox')).toBe(grab('chrome'));
    expect(grab('chrome')).toBe('https://nvspavankalyanch.github.io/clawdkit/docs/feedback.html');
  });
});
