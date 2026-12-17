// Regression baseline: snapshots of every export path for a legacy chat
// (artifacts embedded in the conversation JSON). Snapshots were generated on
// v1.4.6 code, before library-artifact detection was added in v1.5.0, so any
// change in legacy output fails here.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import utils from '../chrome/utils.js';

const { convertToMarkdown, convertToText, convertToHTML, convertToObsidian, extractArtifactFiles } = utils;

const legacy = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/legacy-chat.json', import.meta.url)), 'utf8')
);
const ID = legacy.uuid;

// convertToMarkdown logs debug output; keep the test run quiet.
vi.spyOn(console, 'log').mockImplementation(() => {});

describe('legacy chat export — unchanged output', () => {
  it('Markdown', () => {
    expect(convertToMarkdown(legacy, false, ID, true, true)).toMatchSnapshot();
  });

  it('Markdown without artifacts', () => {
    expect(convertToMarkdown(legacy, false, ID, false, false)).toMatchSnapshot();
  });

  it('Obsidian', () => {
    expect(convertToObsidian(legacy, ID, {})).toMatchSnapshot();
  });

  it('Text', () => {
    expect(convertToText(legacy, false, true, true)).toMatchSnapshot();
  });

  it('HTML (PDF)', () => {
    const orig = Date.prototype.toLocaleDateString;
    const spy = vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (locale, opts) {
      return orig.call(this, locale ?? 'en-US', { timeZone: 'UTC', ...opts });
    });
    try {
      expect(convertToHTML(legacy, ID, { theme: 'light' })).toMatchSnapshot();
    } finally {
      spy.mockRestore();
    }
  });

  it('artifact files, every format', () => {
    for (const fmt of ['original', 'markdown', 'text', 'json']) {
      expect(extractArtifactFiles(legacy, fmt)).toMatchSnapshot(fmt);
    }
  });
});
