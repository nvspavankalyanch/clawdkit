// Library artifacts (claude.ai/artifacts, since Sep 2026): the chat JSON only
// links to them. v1.5.0 detects the links and exports them as a manifest plus
// one-line links in every renderer.
//
// Fixtures here are synthetic. Redacted real chat JSON goes in
// tests/fixtures/new-artifacts/ once the live check (docs/TODO.md) is done.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import utils from '../chrome/utils.js';

const {
  ARTIFACT_LINK_RE,
  ARTIFACT_TYPE_SLUGS,
  classifyArtifactKind,
  extractArtifactRefsFromMessage,
  collectArtifactRefs,
  buildLibraryArtifactsManifest,
  extractArtifactFiles,
  convertToMarkdown,
  convertToObsidian,
  convertToText,
  convertToHTML,
} = utils;

vi.spyOn(console, 'log').mockImplementation(() => {});

const ID22 = 'AbCdEfGhIjKlMnOpQrStUv';
const UUID = '0F8E1234-ABCD-4ef0-9876-1234567890AB';
const UUID_LC = UUID.toLowerCase();
const DOC_URL = `https://claude.ai/artifact/${ID22}`;

const assistant = (uuid, content, parent = 'h1') => ({ uuid, sender: 'assistant', parent_message_uuid: parent, content });
const human = (uuid, text, parent = '00000000-0000-4000-8000-000000000000') => ({
  uuid, sender: 'human', parent_message_uuid: parent, content: [{ type: 'text', text }],
});
const chat = (messages, extra = {}) => ({
  uuid: 'c0ffee00-0000-4000-8000-000000000001',
  name: 'New artifacts chat',
  model: 'claude-sonnet-4-6',
  created_at: '2026-10-01T12:00:00Z',
  updated_at: '2026-10-01T12:10:00Z',
  current_leaf_message_uuid: messages[messages.length - 1].uuid,
  chat_messages: messages,
  ...extra,
});
const ids = refs => refs.map(r => r.id);

describe('ARTIFACT_LINK_RE', () => {
  const match = s => {
    const m = s.match(ARTIFACT_LINK_RE);
    return m ? m[2] : null;
  };

  it('matches 22-character ids, UUIDs and title prefixes', () => {
    expect(match(DOC_URL)).toBe(ID22);
    expect(match(`https://claude.ai/artifact/${UUID}`)).toBe(UUID);
    expect(match(`https://claude.ai/artifact/q3-launch-plan-${ID22}`)).toBe(ID22);
    expect(match(`https://claude.ai/artifact/q3-plan-${UUID_LC}`)).toBe(UUID_LC);
    expect(match(`https://claude.ai/code/artifact/${UUID_LC}`)).toBe(UUID_LC);
  });

  it('rejects lookalike hosts, longer ids and other paths', () => {
    expect(match(`https://claude.ai.example.com/artifact/${ID22}`)).toBeNull();
    expect(match(`https://evilclaude.ai/artifact/${ID22}`)).toBeNull();
    expect(match(`https://claude.ai/artifact/${ID22}ABCDEFGH`)).toBeNull();
    expect(match(`https://claude.ai/chat/${UUID_LC}`)).toBeNull();
    expect(match(`https://claude.site/artifacts/${UUID_LC}`)).toBeNull();
  });
});

describe('classifyArtifactKind', () => {
  it('prefers exact type_slug and type.url over /code/artifact/ fallback', () => {
    expect(classifyArtifactKind(`https://claude.ai/code/artifact/${UUID_LC}`, {
      type: { url: 'https://claude.ai/code/artifact/c8f0b311-af6a-4d22-a07b-61eb818fc35d' },
    })).toBe('docs');
    expect(classifyArtifactKind(`https://claude.ai/code/artifact/${UUID_LC}`, {
      type_slug: '3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61',
    })).toBe('slides');
    expect(classifyArtifactKind(`https://claude.ai/code/artifact/${UUID_LC}`, {
      typeSlug: 'bcd2878f-a88d-4094-a616-8e39d8a5fd8a',
    })).toBe('design');
    expect(classifyArtifactKind(`https://claude.ai/code/artifact/${UUID_LC}`, { type: 'docs' })).toBe('docs');
  });

  it('falls back to page for untyped /code/artifact/ links', () => {
    expect(classifyArtifactKind(`https://claude.ai/code/artifact/${UUID_LC}`)).toBe('page');
  });

  it('reads type-like input fields', () => {
    expect(classifyArtifactKind(DOC_URL, { type: 'Docs' })).toBe('docs');
    expect(classifyArtifactKind(DOC_URL, { typeTitle: 'Design System' })).toBe('design');
    expect(classifyArtifactKind(DOC_URL, { artifact_type: 'slide_deck' })).toBe('slides');
    expect(classifyArtifactKind(DOC_URL, { kind: 'whiteboard' })).toBe('whiteboard');
    expect(classifyArtifactKind(DOC_URL, { template: 'spreadsheet' })).toBe('sheets');
    expect(classifyArtifactKind(DOC_URL, { type: 'data-dashboard' })).toBe('data');
    expect(classifyArtifactKind(DOC_URL, { type: 'design' })).toBe('design');
    expect(classifyArtifactKind(DOC_URL, { type: 'motion' })).toBe('motion');
    expect(classifyArtifactKind(DOC_URL, { integration_name: 'Claude Docs' })).toBe('docs');
  });

  it('falls back to unknown', () => {
    expect(classifyArtifactKind(DOC_URL)).toBe('unknown');
    expect(classifyArtifactKind(DOC_URL, { type: 42, title: 'Docs about slides' })).toBe('unknown');
  });
});

describe('extractArtifactRefsFromMessage', () => {
  it('finds a link in plain text and takes the title from a Markdown link', () => {
    const refs = extractArtifactRefsFromMessage(assistant('a1', [
      { type: 'text', text: `I made it: [Q3 Launch Plan](${DOC_URL}).` },
    ]));
    expect(refs).toEqual([{
      id: ID22, url: DOC_URL, slug: null, shortId: ID22, typeSlug: null, fileId: null, version: null,
      title: 'Q3 Launch Plan', kind: 'unknown', source: 'text', messageUuid: 'a1',
    }]);
  });

  it('finds a link in tool_use input, with title and kind hints', () => {
    const refs = extractArtifactRefsFromMessage(assistant('a1', [
      { type: 'tool_use', name: 'create_artifact', input: { type: 'docs', title: 'Spec', url: `https://claude.ai/artifact/spec-${UUID}` } },
    ]));
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ id: UUID_LC, title: 'Spec', kind: 'docs', source: 'tool_use' });
  });

  it('finds a link in a tool_result', () => {
    const refs = extractArtifactRefsFromMessage(assistant('a1', [
      { type: 'tool_result', content: [{ type: 'text', text: `{"url":"${DOC_URL}","version":"3-ab12cd"}` }] },
    ]));
    expect(ids(refs)).toEqual([ID22]);
    expect(refs[0].source).toBe('tool_result');
    expect(refs[0].title).toBe(`Artifact ${ID22.slice(0, 8)}`);
  });

  it('uses the link title prefix when nothing better is known, and upgrades it later', () => {
    const PREFIXED = `https://claude.ai/artifact/pitch-deck-${ID22}`;
    const refs = extractArtifactRefsFromMessage(assistant('a1', [
      { type: 'tool_result', content: [{ type: 'text', text: PREFIXED }] },
    ]));
    expect(refs[0].title).toBe('pitch deck');

    const data = chat([
      human('h1', 'go'),
      assistant('a1', [{ type: 'tool_result', content: [{ type: 'text', text: PREFIXED }] }]),
      human('h2', 'more', 'a1'),
      assistant('a2', [{ type: 'text', text: `Updated [Pitch Deck v2](${DOC_URL})` }], 'h2'),
    ]);
    expect(collectArtifactRefs(data)[0].title).toBe('Pitch Deck v2');
  });

  it('finds a link in message.text (older shape)', () => {
    const refs = extractArtifactRefsFromMessage({ uuid: 'a1', sender: 'assistant', text: `See ${DOC_URL}` });
    expect(ids(refs)).toEqual([ID22]);
  });

  it('dedupes repeats within a message and upgrades the fallback title', () => {
    const refs = extractArtifactRefsFromMessage(assistant('a1', [
      { type: 'tool_result', content: [{ type: 'text', text: DOC_URL }] },
      { type: 'text', text: `Here: [Roadmap](${DOC_URL}) and again ${DOC_URL}` },
    ]));
    expect(refs).toHaveLength(1);
    expect(refs[0].title).toBe('Roadmap');
    expect(refs[0].source).toBe('tool_result');
  });

  it('ignores human messages and thinking blocks', () => {
    expect(extractArtifactRefsFromMessage(human('h1', `look at ${DOC_URL}`))).toEqual([]);
    expect(extractArtifactRefsFromMessage(assistant('a1', [{ type: 'thinking', thinking: DOC_URL }]))).toEqual([]);
  });

  it('leaves content the legacy extractor owns alone', () => {
    const refs = extractArtifactRefsFromMessage(assistant('a1', [
      { type: 'tool_use', name: 'create_file', input: { path: '/out/links.md', file_text: `- ${DOC_URL}` } },
      { type: 'tool_use', name: 'artifacts', display_content: { type: 'code_block', code: DOC_URL, language: 'markdown', filename: 'a.md' } },
      { type: 'text', text: `<antArtifact identifier="x" type="text/markdown" title="X">${DOC_URL}</antArtifact>` },
    ]));
    expect(refs).toEqual([]);
  });
});

describe('collectArtifactRefs', () => {
  it('walks only the current branch and dedupes across messages', () => {
    const SECOND = `https://claude.ai/code/artifact/${UUID_LC}`;
    const data = chat([
      human('h1', 'make a doc'),
      assistant('a1', [{ type: 'text', text: `Done: ${DOC_URL}` }]),
      assistant('off', [{ type: 'text', text: 'https://claude.ai/artifact/ZZZZZZZZZZZZZZZZZZZZZZ' }], 'h1'),
      human('h2', 'and a page', 'a1'),
      assistant('a2', [
        { type: 'text', text: `Updated [Launch doc](${DOC_URL}); page: ${SECOND}` },
      ], 'h2'),
    ]);
    const refs = collectArtifactRefs(data);
    expect(ids(refs)).toEqual([ID22, UUID_LC]);
    expect(refs[0]).toMatchObject({ messageUuid: 'a1', title: 'Launch doc' });
    expect(refs[1]).toMatchObject({ messageUuid: 'a2', kind: 'page' });
  });

  it('returns nothing for the legacy fixture', () => {
    const legacy = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/legacy-chat.json', import.meta.url)), 'utf8'));
    expect(collectArtifactRefs(legacy)).toEqual([]);
  });

  it('unifies UUID + 22-char viewer ID and ignores type.url on the real Step 0 Docs fixture', () => {
    const docsChat = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/new-artifacts/chat-with-docs-artifact.json', import.meta.url)), 'utf8'));
    const refs = collectArtifactRefs(docsChat);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toEqual({
      id: 'bbbbbbbb-2222-4222-8222-222222222222',
      url: 'https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv',
      slug: 'bbbbbbbb-2222-4222-8222-222222222222',
      shortId: 'AbCdEfGhIjKlMnOpQrStUv',
      typeSlug: 'c8f0b311-af6a-4d22-a07b-61eb818fc35d',
      fileId: '19b14f1b-9c47',
      version: null,
      title: 'Sample Project Plan',
      kind: 'docs',
      source: 'tool_result',
      messageUuid: 'm2',
    });
    // Manifest should contain exactly 1 row (no duplicate UUID row, no phantom Docs type row)
    const md = buildLibraryArtifactsManifest(refs, docsChat);
    expect(md).toContain('| Sample Project Plan | Docs | <https://claude.ai/artifact/AbCdEfGhIjKlMnOpQrStUv> |');
    expect(md).not.toContain('c8f0b311-af6a-4d22-a07b-61eb818fc35d');
  });

  it('pairs Artifact tool_use (short ID) with Artifact tool_result (UUID + type.url) for Slides/Design/Sheets', () => {
    const slideUuid = '12345678-1234-4123-8123-1234567890ab';
    const slideShort = 'XyZaBcDeFgHiJkLmNoPqRs';
    const slideUrl = `https://claude.ai/artifact/${slideShort}`;
    const data = chat([
      human('h1', 'make a deck'),
      assistant('a1', [
        { type: 'tool_use', id: 'toolu_open1', name: 'Artifact', input: { action: 'open', url: slideUrl } },
        {
          type: 'tool_result',
          tool_use_id: 'toolu_open1',
          name: 'Artifact',
          content: [{ type: 'text', text: `Opened https://claude.ai/code/artifact/${slideUuid}` }],
          structured_content: {
            artifact_id: slideUuid,
            title: 'Q4 Pitch Deck',
            type: { url: 'https://claude.ai/code/artifact/3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61' },
            url: `https://claude.ai/code/artifact/${slideUuid}`,
          },
        },
        { type: 'text', text: `[Q4 Pitch Deck](${slideUrl}) is ready.` },
      ]),
    ]);
    const refs = collectArtifactRefs(data);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      id: slideUuid,
      slug: slideUuid,
      shortId: slideShort,
      url: slideUrl,
      typeSlug: '3e9dc3d6-8a10-4143-ac0b-5af4f2b03a61',
      title: 'Q4 Pitch Deck',
      kind: 'slides',
    });
  });

  it('merges aliases across messages when short ID and UUID appear separately first', () => {
    const docUuid = '22222222-3333-4444-8555-666666666666';
    const docShort = 'MnOpQrStUvWxYz12345678';
    const viewerUrl = `https://claude.ai/artifact/${docShort}`;
    const data = chat([
      human('h1', 'start'),
      assistant('a1', [{ type: 'text', text: `Draft at ${viewerUrl}` }]),
      human('h2', 'update', 'a1'),
      assistant('a2', [{ type: 'text', text: `Internal link https://claude.ai/code/artifact/${docUuid}` }], 'h2'),
      human('h3', 'finalize', 'a2'),
      assistant('a3', [
        {
          type: 'tool_result',
          name: 'mcp__Claude_Docs__read',
          content: [{
            type: 'text',
            text: JSON.stringify({ frame: { slug: docUuid, url: viewerUrl } }),
          }],
        },
      ], 'h3'),
    ]);
    const refs = collectArtifactRefs(data);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      id: docUuid,
      slug: docUuid,
      shortId: docShort,
      url: viewerUrl,
      kind: 'docs',
      messageUuid: 'a1',
    });
  });

  it('never registers core type_slug UUIDs as user artifacts even if linked directly', () => {
    const typeLinks = Object.keys(ARTIFACT_TYPE_SLUGS)
      .map(slug => `https://claude.ai/code/artifact/${slug}`)
      .join(' ');
    const refs = extractArtifactRefsFromMessage(assistant('a1', [{ type: 'text', text: typeLinks }]));
    expect(refs).toEqual([]);
  });
});

describe('manifest and artifact files', () => {
  const data = chat([
    human('h1', 'make a doc'),
    assistant('a1', [{ type: 'text', text: `Done: [Budget | 2027](${DOC_URL})` }]),
  ]);

  it('builds a table that escapes pipes', () => {
    const md = buildLibraryArtifactsManifest(collectArtifactRefs(data), data);
    expect(md).toContain('# Library artifacts');
    expect(md).toContain('**Conversation:** New artifacts chat');
    expect(md).toContain('https://claude.ai/chat/c0ffee00-0000-4000-8000-000000000001');
    expect(md).toContain(`| Budget \\| 2027 | Unknown | <${DOC_URL}> | Link only: content export not supported yet |`);
  });

  it('appends _library_artifacts.md only when references exist', () => {
    const files = extractArtifactFiles(data, 'original');
    expect(files.map(f => f.filename)).toEqual(['_library_artifacts.md']);
    expect(files[0].content).toContain(DOC_URL);

    const plain = chat([human('h1', 'hi'), assistant('a1', [{ type: 'text', text: 'hello' }])]);
    expect(extractArtifactFiles(plain, 'original')).toEqual([]);
  });

  it('keeps names unique next to a legacy artifact with the same name', () => {
    const clash = chat([
      human('h1', 'go'),
      assistant('a1', [
        { type: 'tool_use', name: 'artifacts', display_content: { type: 'code_block', code: '# hi', language: 'markdown', filename: '_library_artifacts.md' } },
        { type: 'text', text: DOC_URL },
      ]),
    ]);
    expect(extractArtifactFiles(clash, 'original').map(f => f.filename))
      .toEqual(['_library_artifacts.md', '_library_artifacts_1.md']);
  });
});

describe('renderers add a link line where the artifact appeared', () => {
  const data = chat([
    human('h1', 'make a doc'),
    assistant('a1', [
      { type: 'tool_use', name: 'create_artifact', input: { type: 'docs', title: 'Plan <b>&', url: DOC_URL } },
      { type: 'text', text: 'Your doc is ready.' },
    ]),
  ]);

  it('Markdown and Obsidian', () => {
    const line = `> 🔗 **Artifact (Docs):** [Plan <b>&](${DOC_URL}) _(library artifact, link only)_`;
    const md = convertToMarkdown(data, false, data.uuid, true, true);
    expect(md).toContain(line);
    expect(md.indexOf('Your doc is ready.')).toBeLessThan(md.indexOf(line));
    expect(convertToObsidian(data, data.uuid, {})).toContain(line);
  });

  it('Text', () => {
    expect(convertToText(data, false, true, true)).toContain(`[Artifact link: Plan <b>& (Docs) ${DOC_URL}]`);
  });

  it('HTML escapes the title', () => {
    const html = convertToHTML(data, data.uuid, {});
    expect(html).toContain(`<a href="${DOC_URL}" target="_blank" rel="noopener">Plan &lt;b&gt;&amp;</a>`);
    expect(html).toContain('· Docs · library artifact, link only');
    expect(html).not.toContain('Plan <b>');
  });

  it('is left out when artifacts are turned off', () => {
    expect(convertToMarkdown(data, false, data.uuid, false, true)).not.toContain(DOC_URL);
    expect(convertToText(data, false, false, true)).not.toContain(DOC_URL);
    expect(convertToHTML(data, data.uuid, { includeArtifacts: false })).not.toContain(DOC_URL);
  });
});

describe('browser mirror', () => {
  it('firefox/utils.js matches chrome/utils.js', () => {
    const read = p => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
    expect(read('../firefox/utils.js')).toBe(read('../chrome/utils.js'));
  });
});
