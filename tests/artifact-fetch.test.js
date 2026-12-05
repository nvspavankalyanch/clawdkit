// Tests for Step 3: Library artifact content fetching (Claude Docs via claude.ai/api/frame/*).
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import utils from '../chrome/utils.js';
import artifactFetch from '../chrome/artifact-fetch.js';

const {
  collectArtifactRefs,
  extractArtifactFiles,
} = utils;

const {
  resolveArtifactRefs,
  resolveLibraryArtifactsForConversation,
  _sanitizeArtifactFilename,
  _decodeBase64ToBytes,
  _decodeBytesToUtf8,
} = artifactFetch;

const readFixture = rel => JSON.parse(
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
);
const readText = rel => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const ORG_ID = 'org-11111111-2222-4333-8444-555555555555';
const docsChat = readFixture('./fixtures/new-artifacts/chat-with-docs-artifact.json');
const frameListFixture = readFixture('./fixtures/new-artifacts/frame-artifacts-list.json');
const docsMetaExportFixture = readFixture('./fixtures/new-artifacts/frame-docs-meta-and-export.json');

function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('artifact-fetch helpers', () => {
  it('decodes UTF-8 base64 accurately including multi-byte characters', () => {
    const original = '# Plan — Q4 🚀\n\nCafé & résumé';
    const b64 = Buffer.from(original, 'utf8').toString('base64');
    const bytes = _decodeBase64ToBytes(b64);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(_decodeBytesToUtf8(bytes)).toBe(original);
  });

  it('sanitizes filenames cleanly and prevents duplicate extensions', () => {
    expect(_sanitizeArtifactFilename('Q4: Plan / Draft?.md', '.md', 'abcd1234')).toBe('Q4_ Plan _ Draft_.md');
    expect(_sanitizeArtifactFilename('   ', '.docx', 'abcd1234-ef')).toBe('artifact_abcd1234.docx');
    expect(_sanitizeArtifactFilename('Report.PDF', '.pdf', '12345678')).toBe('Report.pdf');
  });
});

describe('resolveArtifactRefs — Claude Docs happy paths', () => {
  it('fetches Docs metadata and Markdown export using X-Frame-CP: go and session cookies', async () => {
    const calls = [];
    const fetchImpl = vi.fn(async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes('/api/frame/bbbbbbbb-2222-4222-8222-222222222222')) {
        return jsonRes(docsMetaExportFixture.sample_frame_metadata);
      }
      if (url.includes('/api/frame/mcp/call')) {
        return jsonRes(docsMetaExportFixture.sample_docs_export_response);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const refs = collectArtifactRefs(docsChat);
    const { refs: resolved, files } = await resolveArtifactRefs(ORG_ID, refs, {
      docsFormat: 'markdown',
      fetchImpl,
    });

    expect(calls).toHaveLength(2);
    // 1. Metadata call
    expect(calls[0].url).toContain(`https://claude.ai/api/frame/bbbbbbbb-2222-4222-8222-222222222222?org=${ORG_ID}`);
    expect(calls[0].opts.credentials).toBe('include');
    expect(calls[0].opts.headers['X-Frame-CP']).toBe('go');
    // 2. MCP export call
    expect(calls[1].url).toBe(`https://claude.ai/api/frame/mcp/call?org=${ORG_ID}`);
    expect(calls[1].opts.method).toBe('POST');
    expect(calls[1].opts.credentials).toBe('include');
    expect(calls[1].opts.headers['X-Frame-CP']).toBe('go');
    expect(JSON.parse(calls[1].opts.body)).toEqual({
      slug: 'bbbbbbbb-2222-4222-8222-222222222222',
      server: 'Claude Docs',
      tool: 'export',
      input: {
        container: { kind: 'project', id: 'bbbbbbbb-2222-4222-8222-222222222222' },
        file: '19b14f1b-9c47',
        format: 'markdown',
      },
      mcpToken: 's.<TOKEN>',
    });

    expect(files).toHaveLength(1);
    expect(files[0].filename).toBe('Sample Project Plan.md');
    expect(files[0].content).toBe('# Sample Project Plan\n\nInitial draft.\n');
    expect(resolved[0].status).toBe('Exported (Sample Project Plan.md)');
    expect(resolved[0].version).toBe('1796488847-9d8a');
  });

  it('exports binary Uint8Array for docx and pdf formats', async () => {
    const fakeDocxBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const b64 = Buffer.from(fakeDocxBytes).toString('base64');
    const fetchImpl = vi.fn(async (url, opts) => {
      if (url.includes('/api/frame/mcp/call')) {
        const body = JSON.parse(opts.body);
        expect(body.input.format).toBe('docx');
        return jsonRes({
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                verdict: 'allow',
                data: { name: 'Sample Project Plan.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes_b64: b64 },
              }),
            }],
          },
        });
      }
      return jsonRes(docsMetaExportFixture.sample_frame_metadata);
    });

    const refs = collectArtifactRefs(docsChat);
    const { refs: resolved, files } = await resolveArtifactRefs(ORG_ID, refs, {
      docsFormat: 'docx',
      fetchImpl,
    });

    expect(files).toHaveLength(1);
    expect(files[0].filename).toBe('Sample Project Plan.docx');
    expect(files[0].content).toBeInstanceOf(Uint8Array);
    expect(Array.from(files[0].content)).toEqual(Array.from(fakeDocxBytes));
    expect(resolved[0].status).toBe('Exported (Sample Project Plan.docx)');
  });

  it('resolves a 22-char short viewer link via /api/frame/artifacts when UUID is missing', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/api/frame/artifacts?')) {
        return jsonRes(frameListFixture.sample_list_response);
      }
      if (url.includes('/api/frame/bbbbbbbb-2222-4222-8222-222222222222')) {
        return jsonRes(docsMetaExportFixture.sample_frame_metadata);
      }
      if (url.includes('/api/frame/mcp/call')) {
        return jsonRes(docsMetaExportFixture.sample_docs_export_response);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const shortOnlyRef = [{
      id: 'AbCdEfGhIjKlMnOpQrStUv',
      url: 'https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv',
      slug: null,
      shortId: 'AbCdEfGhIjKlMnOpQrStUv',
      typeSlug: null,
      fileId: null,
      version: null,
      title: 'Artifact AbCdEfGh',
      kind: 'unknown',
      source: 'text',
      messageUuid: 'm1',
    }];

    const { refs: resolved, files } = await resolveArtifactRefs(ORG_ID, shortOnlyRef, { fetchImpl });
    expect(files).toHaveLength(1);
    expect(files[0].filename).toBe('Sample Project Plan.md');
    expect(resolved[0].kind).toBe('docs');
    expect(resolved[0].title).toBe('Sample Project Plan');
    expect(resolved[0].status).toBe('Exported (Sample Project Plan.md)');
  });
});

describe('resolveArtifactRefs — caching and concurrency', () => {
  it('reuses cached metadata and content across calls in the same export', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/api/frame/mcp/call')) return jsonRes(docsMetaExportFixture.sample_docs_export_response);
      return jsonRes(docsMetaExportFixture.sample_frame_metadata);
    });

    const cache = new Map();
    const refs = collectArtifactRefs(docsChat);

    await resolveArtifactRefs(ORG_ID, refs, { cache, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const second = await resolveArtifactRefs(ORG_ID, refs, { cache, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2); // Zero extra network calls!
    expect(second.files).toHaveLength(1);
    expect(second.refs[0].status).toBe('Exported (Sample Project Plan.md)');
  });

  it('caps concurrent requests to max 2 at a time', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchImpl = vi.fn(async (url) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 15));
      inFlight--;
      if (url.includes('/api/frame/mcp/call')) {
        return jsonRes(docsMetaExportFixture.sample_docs_export_response);
      }
      return jsonRes(docsMetaExportFixture.sample_frame_metadata);
    });

    const fiveRefs = [1, 2, 3, 4, 5].map(n => ({
      id: `00000000-0000-4000-8000-00000000000${n}`,
      slug: `00000000-0000-4000-8000-00000000000${n}`,
      shortId: null,
      url: `https://claude.ai/code/artifact/00000000-0000-4000-8000-00000000000${n}`,
      kind: 'docs',
      title: `Doc ${n}`,
      fileId: `tab-${n}`,
      messageUuid: `m${n}`,
    }));

    const { files } = await resolveArtifactRefs(ORG_ID, fiveRefs, { fetchImpl });
    expect(files).toHaveLength(5);
    expect(maxInFlight).toBeLessThanOrEqual(2);
    // Dedupes identical suggested names from mock fixture cleanly
    expect(files.map(f => f.filename)).toEqual([
      'Sample Project Plan.md',
      'Sample Project Plan_1.md',
      'Sample Project Plan_2.md',
      'Sample Project Plan_3.md',
      'Sample Project Plan_4.md',
    ]);
  });
});

describe('resolveArtifactRefs — graceful fallbacks', () => {
  it.each([
    [401, '401 unauthorized'],
    [403, '403 forbidden'],
    [404, '404 not found'],
    [429, '429 rate limited'],
    [500, 'HTTP 500'],
  ])('falls back to link on HTTP %i with clear reason in Status', async (status, expectedSubstr) => {
    const fetchImpl = vi.fn(async () => jsonRes({ error: 'nope' }, status));
    const refs = collectArtifactRefs(docsChat);
    const { refs: resolved, files } = await resolveArtifactRefs(ORG_ID, refs, { fetchImpl });

    expect(files).toEqual([]);
    expect(resolved[0].status).toContain('Link only:');
    expect(resolved[0].status).toContain(expectedSubstr);
  });

  it('falls back cleanly on timeout (AbortError)', async () => {
    const fetchImpl = vi.fn(async (_url, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }));

    const refs = collectArtifactRefs(docsChat);
    const { refs: resolved, files } = await resolveArtifactRefs(ORG_ID, refs, {
      fetchImpl,
      timeoutMs: 25,
    });
    expect(files).toEqual([]);
    expect(resolved[0].status).toContain('timed out');
  });

  it('falls back when mcpToken is missing or export verdict is denied', async () => {
    const noTokenMeta = { ...docsMetaExportFixture.sample_frame_metadata, capabilities: {} };
    const fetchNoToken = vi.fn(async () => jsonRes(noTokenMeta));
    const r1 = await resolveArtifactRefs(ORG_ID, collectArtifactRefs(docsChat), { fetchImpl: fetchNoToken });
    expect(r1.files).toEqual([]);
    expect(r1.refs[0].status).toContain('no MCP token');

    const fetchDenied = vi.fn(async (url) => {
      if (url.includes('/api/frame/mcp/call')) {
        return jsonRes({ result: { content: [{ type: 'text', text: JSON.stringify({ verdict: 'deny', reason: 'missing_file' }) }] } });
      }
      return jsonRes(docsMetaExportFixture.sample_frame_metadata);
    });
    const r2 = await resolveArtifactRefs(ORG_ID, collectArtifactRefs(docsChat), { fetchImpl: fetchDenied });
    expect(r2.files).toEqual([]);
    expect(r2.refs[0].status).toContain('missing_file');
  });

  it('skips all network calls when fetchLibraryArtifacts is disabled or kind is unsupported', async () => {
    const fetchImpl = vi.fn();
    const refs = collectArtifactRefs(docsChat);

    const disabled = await resolveArtifactRefs(ORG_ID, refs, { fetchLibraryArtifacts: false, fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(disabled.files).toEqual([]);
    expect(disabled.refs[0].status).toBe('Link only: fetching disabled in settings');

    const slidesRef = [{
      id: '33333333-4444-4555-8666-777777777777',
      slug: '33333333-4444-4555-8666-777777777777',
      url: 'https://claude.ai/artifact/XyZaBcDeFgHiJkLmNoPqRs',
      kind: 'slides',
      title: 'Pitch Deck',
      messageUuid: 'm1',
    }];
    const unsupported = await resolveArtifactRefs(ORG_ID, slidesRef, { fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(unsupported.files).toEqual([]);
    expect(unsupported.refs[0].status).toBe('Link only: Slides content export not supported yet');
  });
});

describe('resolveLibraryArtifactsForConversation (end-to-end with extractArtifactFiles)', () => {
  it('updates _library_artifacts.md status and appends downloaded Docs file', async () => {
    const fetchImpl = vi.fn(async (url) => {
      if (url.includes('/api/frame/mcp/call')) return jsonRes(docsMetaExportFixture.sample_docs_export_response);
      return jsonRes(docsMetaExportFixture.sample_frame_metadata);
    });

    const baseFiles = extractArtifactFiles(docsChat, 'original');
    expect(baseFiles.map(f => f.filename)).toEqual(['_library_artifacts.md']);

    const resolvedFiles = await resolveLibraryArtifactsForConversation(ORG_ID, docsChat, baseFiles, {
      docsFormat: 'markdown',
      fetchImpl,
    });

    expect(resolvedFiles.map(f => f.filename)).toEqual([
      '_library_artifacts.md',
      'Sample Project Plan.md',
    ]);
    expect(resolvedFiles[0].content).toContain('| Sample Project Plan | Docs | <https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv> | Exported (Sample Project Plan.md) |');
    expect(resolvedFiles[1].content).toBe('# Sample Project Plan\n\nInitial draft.\n');
  });

  it('makes zero network calls and leaves legacy chat files untouched', async () => {
    const legacy = readFixture('./fixtures/legacy-chat.json');
    const fetchImpl = vi.fn();
    const baseFiles = extractArtifactFiles(legacy, 'original');
    const out = await resolveLibraryArtifactsForConversation(ORG_ID, legacy, baseFiles, { fetchImpl });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(out).toEqual(baseFiles);
  });
});

describe('Chrome & Firefox build parity for Step 3', () => {
  it('firefox/artifact-fetch.js matches chrome/artifact-fetch.js', () => {
    expect(readText('../firefox/artifact-fetch.js')).toBe(readText('../chrome/artifact-fetch.js'));
  });

  it('both manifests include artifact-fetch.js before content.js with no new host permissions', () => {
    const chromeManifest = readFixture('../chrome/manifest.json');
    const firefoxManifest = readFixture('../firefox/manifest.json');

    expect(chromeManifest.version).toBe(firefoxManifest.version);
    expect(chromeManifest.host_permissions).toEqual(['https://claude.ai/*']);
    expect(firefoxManifest.permissions).not.toContain('https://*.frame.claudeusercontent.com/*');

    for (const m of [chromeManifest, firefoxManifest]) {
      const js = m.content_scripts[0].js;
      expect(js.indexOf('artifact-fetch.js')).toBeGreaterThan(js.indexOf('utils.js'));
      expect(js.indexOf('artifact-fetch.js')).toBeLessThan(js.indexOf('content.js'));
    }
  });

  it('both background.js files inject artifact-fetch.js in both injection lists', () => {
    for (const p of ['../chrome/background.js', '../firefox/background.js']) {
      const src = readText(p);
      const matches = src.match(/'artifact-fetch\.js'/g) || [];
      expect(matches).toHaveLength(2);
    }
  });

  it('both browse.html files load artifact-fetch.js', () => {
    for (const p of ['../chrome/browse.html', '../firefox/browse.html']) {
      const html = readText(p);
      expect(html).toContain('<script src="artifact-fetch.js"></script>');
    }
  });
});
