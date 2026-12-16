import { describe, it, expect } from 'vitest';
import utils from '../chrome/utils.js';

const { fetchMemoryData, buildMemoryExportFiles, addMemoryToZipFolder } = utils;

const ORG = 'org-1';
const PROJECT = '11111111-2222-3333-4444-555555555555';

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Tiny router over the claude.ai endpoints the memory export uses
function mockFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    for (const r of routes) {
      if (r.method === method && url.includes(r.match)) return r.handle(body, url);
    }
    return jsonResponse(404, { type: 'error' });
  };
  return { impl, calls };
}

const melangeFiles = {
  '/preferences.md': { content: '---\nname: prefs\n---\nLikes short answers.', category_id: 'you', display_name: 'Preferences', description: 'How I like answers', updated_at: '2026-12-01T10:00:00Z' },
  '/areas/clawdkit.md': { content: 'ClawdKit is a browser extension.', category_id: 'areas', display_name: 'clawdkit', description: '', updated_at: '2026-12-02T10:00:00Z' },
  '/people/mom.md': { content: 'Mom notes.', category_id: 'people', display_name: 'mom', description: 'Family', updated_at: '2026-12-03T10:00:00Z' },
};

const categories = [
  { id: 'you', display_name: 'You', sort_order: 0, behavior_hint: 'profile' },
  { id: 'areas', display_name: 'Areas', sort_order: 2, behavior_hint: null },
  { id: 'people', display_name: 'People', sort_order: 3, behavior_hint: null },
];

function accountRoutes(overrides = {}) {
  return [
    { method: 'GET', match: '/memory/settings', handle: () => jsonResponse(200, { memory_mode: 'melange' }) },
    {
      method: 'POST', match: '/melange/list', handle: () => overrides.list || jsonResponse(200, {
        data: Object.entries(melangeFiles).map(([path, f]) => ({ path, category_id: f.category_id, display_name: f.display_name, description: f.description, updated_at: f.updated_at, project_uuid: null })),
        categories,
      }),
    },
    {
      method: 'POST', match: '/melange/read', handle: (body) => {
        if (overrides.failRead === body.path) return jsonResponse(500, {});
        const f = melangeFiles[body.path];
        return f ? jsonResponse(200, { path: body.path, content: f.content }) : jsonResponse(404, {});
      },
    },
    { method: 'GET', match: '/memory', handle: () => overrides.classic || jsonResponse(200, { memory: '', controls: [], updated_at: '2026-12-16T05:57:30Z' }) },
    { method: 'GET', match: '/api/account_profile', handle: () => overrides.profile || jsonResponse(200, { conversation_preferences: 'Be direct.', cowork_global_instructions: '' }) },
  ];
}

describe('fetchMemoryData', () => {
  it('lists and reads every file based memory file for the account', async () => {
    const { impl, calls } = mockFetch(accountRoutes());
    const data = await fetchMemoryData(ORG, { fetchImpl: impl });

    expect(data.scope).toBe('account');
    expect(data.settings.memory_mode).toBe('melange');
    expect(data.files.map(f => f.path).sort()).toEqual(Object.keys(melangeFiles).sort());
    expect(data.files.find(f => f.path === '/people/mom.md').content).toBe('Mom notes.');
    expect(data.categories).toHaveLength(3);
    expect(data.profile.conversation_preferences).toBe('Be direct.');
    expect(data.errors).toEqual([]);

    const list = calls.find(c => c.url.includes('/melange/list'));
    expect(list.method).toBe('POST');
    expect(list.body).toEqual({});
    // read-only: nothing but list/read is ever POSTed
    expect(calls.filter(c => c.method === 'POST').every(c => /melange\/(list|read)$/.test(c.url))).toBe(true);
  });

  it('scopes to a project with path_prefix and project_uuid, and skips the profile', async () => {
    const { impl, calls } = mockFetch(accountRoutes());
    const data = await fetchMemoryData(ORG, { fetchImpl: impl, projectUuid: PROJECT });

    expect(data.scope).toBe('project');
    expect(calls.find(c => c.url.includes('/melange/list')).body).toEqual({ path_prefix: `/projects/${PROJECT}/` });
    expect(calls.some(c => c.url.endsWith(`/memory?project_uuid=${PROJECT}`))).toBe(true);
    expect(calls.some(c => c.url.includes('account_profile'))).toBe(false);
    expect(data.profile).toBeNull();
  });

  it('records a failed file read without dropping the rest', async () => {
    const { impl } = mockFetch(accountRoutes({ failRead: '/areas/clawdkit.md' }));
    const data = await fetchMemoryData(ORG, { fetchImpl: impl });

    expect(data.files.find(f => f.path === '/areas/clawdkit.md').content).toBeNull();
    expect(data.files.find(f => f.path === '/preferences.md').content).toContain('short answers');
    expect(data.errors).toEqual(['Memory file /areas/clawdkit.md: HTTP 500']);
  });

  it('treats a missing melange endpoint as no file memory, not an error', async () => {
    const { impl } = mockFetch(accountRoutes({ list: jsonResponse(405, {}) }));
    const data = await fetchMemoryData(ORG, { fetchImpl: impl });
    expect(data.files).toEqual([]);
    expect(data.errors).toEqual([]);
  });

  it('never throws when fetch itself rejects', async () => {
    const data = await fetchMemoryData(ORG, { fetchImpl: async () => { throw new Error('offline'); } });
    expect(data.files).toEqual([]);
    expect(data.errors.length).toBeGreaterThan(0);
  });
});

describe('buildMemoryExportFiles', () => {
  const exportedAt = '2026-12-16 10:00';

  it('writes each memory file under files/ and an index grouped by category', async () => {
    const { impl } = mockFetch(accountRoutes());
    const data = await fetchMemoryData(ORG, { fetchImpl: impl });
    const built = buildMemoryExportFiles(data, { exportedAt });
    const byPath = Object.fromEntries(built.files.map(f => [f.path, f.content]));

    expect(Object.keys(byPath).sort()).toEqual([
      'README.md',
      'files/areas/clawdkit.md',
      'files/people/mom.md',
      'files/preferences.md',
      'personal_preferences.md',
    ]);
    expect(byPath['files/preferences.md']).toBe(melangeFiles['/preferences.md'].content);
    expect(byPath['personal_preferences.md']).toContain('Be direct.');
    expect(built.fileCount).toBe(3);
    expect(built.hasPreferences).toBe(true);
    expect(built.isEmpty).toBe(false);

    const readme = byPath['README.md'];
    expect(readme).toContain('# Claude memory');
    expect(readme).toContain('Memory system: `melange` (file based memory).');
    expect(readme.indexOf('### You')).toBeLessThan(readme.indexOf('### Areas'));
    expect(readme.indexOf('### Areas')).toBeLessThan(readme.indexOf('### People'));
    expect(readme).toContain('- [Preferences](files/preferences.md) - How I like answers _(updated 2026-12-01)_');
    expect(readme).toContain('- [Personal preferences](personal_preferences.md)');
    expect(readme).not.toMatch(/[–—]/);
  });

  it('exports classic memory and its edits when the account uses classic memory', () => {
    const built = buildMemoryExportFiles({
      scope: 'account',
      settings: { memory_mode: 'classic' },
      files: [],
      categories: [],
      classic: { memory: '  Works on ClawdKit.  ', controls: [{ text: 'Forget my old job' }], updated_at: '2026-11-01T00:00:00Z' },
      profile: null,
      errors: [],
    }, { exportedAt });
    const byPath = Object.fromEntries(built.files.map(f => [f.path, f.content]));
    expect(byPath['classic_memory.md']).toBe('# Memory\n\nWorks on ClawdKit.\n');
    expect(JSON.parse(byPath['classic_memory_controls.json'])).toEqual([{ text: 'Forget my old job' }]);
    expect(byPath['README.md']).toContain('- [Memory summary](classic_memory.md) _(updated 2026-11-01)_');
    expect(built.hasClassic).toBe(true);
  });

  it('strips the project prefix and names the project', () => {
    const built = buildMemoryExportFiles({
      scope: 'project',
      projectUuid: PROJECT,
      files: [{ path: `/projects/${PROJECT}/notes.md`, content: 'Project notes', display_name: 'notes' }],
      categories: [],
      errors: [],
    }, { exportedAt, projectName: 'AI Content Creator' });
    const paths = built.files.map(f => f.path);
    expect(paths).toContain('files/notes.md');
    expect(built.files[0].content).toContain('# Project memory: AI Content Creator');
    expect(built.files[0].content).toContain('### Other');
  });

  it('marks an empty export and keeps unsafe paths inside the folder', () => {
    const empty = buildMemoryExportFiles({ scope: 'project', projectUuid: PROJECT, files: [], errors: [] }, { exportedAt });
    expect(empty.isEmpty).toBe(true);
    expect(empty.files).toHaveLength(1);
    expect(empty.files[0].content).toContain('_This project has no memory yet._');

    const unsafe = buildMemoryExportFiles({
      files: [
        { path: '/../../etc/passwd', content: 'x' },
        { path: '/a:b?.md', content: 'y' },
        { path: '/a:b?.md', content: 'z' },
      ],
      errors: [],
    }, { exportedAt });
    const paths = unsafe.files.map(f => f.path);
    expect(paths).toEqual(['README.md', 'files/etc/passwd', 'files/a_b_.md', 'files/a_b__2.md']);
  });

  it('lists fetch problems in the index', () => {
    const built = buildMemoryExportFiles({
      files: [{ path: '/gone.md', content: null }],
      errors: ['Personal preferences: HTTP 403'],
    }, { exportedAt });
    const readme = built.files[0].content;
    expect(readme).toContain('## Problems');
    expect(readme).toContain('- Personal preferences: HTTP 403');
    expect(readme).toContain('- Memory file /gone.md: not readable');
  });
});

describe('addMemoryToZipFolder', () => {
  it('writes the built files into the given folder', async () => {
    const written = {};
    const folder = { file: (p, c) => { written[p] = c; } };
    const { impl } = mockFetch(accountRoutes());
    const built = await addMemoryToZipFolder(folder, ORG, { fetchImpl: impl, exportedAt: 'now' });
    expect(Object.keys(written).sort()).toEqual(built.files.map(f => f.path).sort());
    expect(written['files/people/mom.md']).toBe('Mom notes.');
  });
});
