import { describe, it, expect } from 'vitest';
import utils from '../chrome/utils.js';

const {
  fetchCodeSessionsData,
  codeEventsToMarkdown,
  buildCodeSessionMarkdown,
  buildCodeSessionsExportFiles,
  addCodeSessionsToZip,
} = utils;

const ORG = 'org-1';

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function mockFetch(handler) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {} });
    const res = handler(url, init);
    return res || jsonResponse(404, { type: 'error' });
  };
  return { impl, calls };
}

let seq = 0;
const ev = (event_type, payload) => ({ event_id: `e${++seq}`, event_type, sequence_num: String(seq), created_at: `2026-12-05T17:${String(seq).padStart(2, '0')}:00Z`, payload: { type: event_type, ...payload } });

function sampleEvents() {
  seq = 0;
  return [
    ev('system', { subtype: 'init' }),
    ev('user', { message: { role: 'user', content: 'Fix the export bug' } }),
    ev('assistant', { message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Let me look.' }, { type: 'text', text: 'Looking at utils.js.' }] } }),
    ev('assistant', { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'git log -1' } }] } }),
    ev('control_request', { request: {} }),
    ev('user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'abc123 Fix thing', is_error: false }] } }),
    ev('rate_limit_event', {}),
    ev('assistant', { message: { role: 'assistant', content: [{ type: 'text', text: 'Done, the fix is in.' }] } }),
    ev('result', { subtype: 'success', is_error: false }),
  ];
}

describe('codeEventsToMarkdown', () => {
  it('keeps the conversation and tool calls in sequence order and drops noise', () => {
    const events = sampleEvents().reverse(); // the API returns newest first
    const md = codeEventsToMarkdown(events).join('\n');
    expect(md.indexOf('## You')).toBeLessThan(md.indexOf('## Claude'));
    expect(md).toContain('Fix the export bug');
    expect(md).toContain('Looking at utils.js.');
    expect(md).toContain('**Tool:** `Bash`');
    expect(md).toContain('"command": "git log -1"');
    expect(md).toContain('<summary>Result of Bash</summary>');
    expect(md).toContain('abc123 Fix thing');
    expect(md.indexOf('Looking at utils.js.')).toBeLessThan(md.indexOf('Done, the fix is in.'));
    // tool traffic stays inside one Claude turn
    expect(md.match(/## Claude/g)).toHaveLength(1);
    expect(md).not.toContain('control_request');
    expect(md).not.toContain('Let me look.');
  });

  it('includes thinking only when asked', () => {
    const md = codeEventsToMarkdown(sampleEvents(), { includeThinking: true }).join('\n');
    expect(md).toContain('<summary>Thinking</summary>');
    expect(md).toContain('Let me look.');
  });

  it('dedupes repeated events and clips huge tool output', () => {
    const events = sampleEvents();
    events.push({ ...events[1] });
    events[5].payload.message.content[0].content = 'x'.repeat(10000);
    const md = codeEventsToMarkdown(events).join('\n');
    expect(md.match(/Fix the export bug/g)).toHaveLength(1);
    expect(md).toContain('more characters)');
  });

  it('shows Cowork posts as messages and wake ups as project events', () => {
    seq = 0;
    const events = [
      ev('user', { message: { role: 'user', content: '<wake reason="thread-activity">\n  new message\n</wake>' } }),
      ev('assistant', { message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__hearthbot__post_message', input: { text: 'I will study the books.' } }] } }),
      ev('assistant', { message: { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'mcp__hearthbot__message_thread', input: { text: 'Thread note.' } }] } }),
    ];
    const md = codeEventsToMarkdown(events).join('\n');
    expect(md).toContain('## Project event');
    expect(md).toContain('**Posted to the project:**\n\nI will study the books.');
    expect(md).toContain('**Posted to a thread:**\n\nThread note.');
    expect(md).not.toContain('**Tool:** `mcp__hearthbot__post_message`');
  });

  it('uses a longer fence when tool output has backticks', () => {
    seq = 0;
    const events = [
      ev('assistant', { message: { content: [{ type: 'tool_use', id: 't', name: 'Read', input: {} }] } }),
      ev('user', { message: { content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'text', text: '```js\ncode\n```' }] }] } }),
    ];
    const md = codeEventsToMarkdown(events).join('\n');
    expect(md).toContain('````\n```js\ncode\n```\n````');
  });
});

describe('buildCodeSessionMarkdown', () => {
  it('writes a metadata header', () => {
    const md = buildCodeSessionMarkdown({
      session: {
        id: 'cse_1', title: 'Fix export', created_at: '2026-12-05T17:15:20.928Z', last_event_at: '2026-12-05T21:38:30Z',
        environment_kind: 'anthropic_cloud', status: 'archived', status_bucket: 'completed',
        config: { origin: 'desktop_app', model: 'claude-opus-5-5', sources: [{ type: 'git_repository', url: 'https://github.com/me/repo', revision: 'refs/heads/develop' }] },
      },
      events: sampleEvents(),
    });
    expect(md.startsWith('# Fix export\n')).toBe(true);
    expect(md).toContain('- Session: `cse_1`');
    expect(md).toContain('- Created: 2026-12-05 17:15 UTC');
    expect(md).toContain('- Started from: desktop_app');
    expect(md).toContain('- Model: claude-opus-5-5');
    expect(md).toContain('- Repository: https://github.com/me/repo (develop)');
    expect(md).toContain('- Status: archived (completed)');
    expect(md).toContain('Fix the export bug');
  });

  it('says so when the events could not be downloaded', () => {
    const md = buildCodeSessionMarkdown({ session: { id: 'x' }, events: null });
    expect(md).toContain('# Untitled session');
    expect(md).toContain('could not be downloaded');
  });
});

function apiHandler(opts = {}) {
  const sessionsPage1 = { data: [{ id: 'cse_a', title: 'Session A', created_at: '2026-12-01T10:00:00Z', config: {} }, { id: 'cse_proj', title: 'proj agent', created_at: '2026-12-02T10:00:00Z' }], next_cursor: 'c2' };
  const sessionsPage2 = { data: [{ id: 'cse_b', title: 'Session/B: two', created_at: '2026-12-03T10:00:00Z', config: {} }, { id: 'cse_a', title: 'Session A dup' }], next_cursor: null };
  return (url) => {
    const u = url.replace('https://claude.ai/v1/code', '');
    if (u.startsWith('/channels?scope=all')) {
      return jsonResponse(200, { data: [{ id: 'chan_1', name: 'Project house', topic: 'Home ideas', channel_session_id: 'cse_proj', overview_session_id: 'cse_proj', visibility: 'private', memory_enabled: false, membership: { account_id: 'user_me' }, members: [] }] });
    }
    if (u === '/sessions?limit=100') return jsonResponse(200, sessionsPage1);
    if (u === '/sessions?limit=100&cursor=c2') return jsonResponse(200, sessionsPage2);
    if (u.startsWith('/sessions/cse_a/events')) {
      if (u.includes('cursor=2')) return jsonResponse(200, { data: [sampleEvents()[1]], next_cursor: null });
      const all = sampleEvents();
      return jsonResponse(200, { data: all.slice(2).reverse(), next_cursor: '2' });
    }
    if (u.startsWith('/sessions/cse_b/events')) return opts.failB ? jsonResponse(500, {}) : jsonResponse(200, { data: sampleEvents() });
    if (u.startsWith('/sessions/cse_proj/events')) {
      seq = 0;
      return jsonResponse(200, { data: [ev('assistant', { message: { content: [{ type: 'tool_use', id: 'p', name: 'mcp__hearthbot__post_message', input: { text: 'Hello project' } }] } })] });
    }
    if (u === '/channels/chan_1/timeline') {
      return jsonResponse(200, { data: [
        { id: 'cmsg_2', body: 'Hello project', author_agent_id: 'cagt_1', created_at: '2026-12-09T09:30:00Z', reply_count: '0', attached_outputs: [{ filename: 'Logo concepts', href: 'https://claude.ai/code/artifact/x' }] },
        { id: 'cmsg_1', body: 'Plan my house', author_account_id: 'user_me', created_at: '2026-12-09T09:26:00Z', reply_count: '2', attachments: [{ filename: 'plan.pdf', size_bytes: '204800' }] },
      ] });
    }
    if (u === '/channels/chan_1/threads/cmsg_1') {
      return jsonResponse(200, { data: [
        { id: 'cmsg_1', body: 'Plan my house', author_account_id: 'user_me', created_at: '2026-12-09T09:26:00Z' },
        { id: 'cmsg_3', body: 'Working on it', author_agent_id: 'cagt_1', created_at: '2026-12-09T09:27:00Z' },
        { id: 'cmsg_4', body: 'Thanks', author_account_id: 'user_other', created_at: '2026-12-09T09:28:00Z' },
      ] });
    }
    if (u === '/channels/chan_1/artifacts') return jsonResponse(200, { data: [{ title: 'House plan', url: 'https://claude.ai/code/artifact/y', updated_at: '2026-12-16T12:15:40Z' }] });
    return null;
  };
}

describe('fetchCodeSessionsData', () => {
  it('pages sessions and events, skips project agent sessions, and sends only GETs with the API headers', async () => {
    const { impl, calls } = mockFetch(apiHandler());
    const progress = [];
    const data = await fetchCodeSessionsData(ORG, { fetchImpl: impl, onProgress: t => progress.push(t) });
    expect(data.errors).toEqual([]);
    expect(data.sessions.map(s => s.session.id)).toEqual(['cse_a', 'cse_b']);
    expect(data.sessions[0].events).toHaveLength(8);
    expect(data.projects).toHaveLength(1);
    expect(data.projects[0].timeline).toHaveLength(2);
    expect(Object.keys(data.projects[0].threads)).toEqual(['cmsg_1']);
    expect(data.projects[0].artifacts).toHaveLength(1);
    expect(data.projects[0].agentEvents).toHaveLength(1);
    expect(calls.every(c => c.method === 'GET')).toBe(true);
    for (const c of calls) {
      expect(c.headers['anthropic-version']).toBe('2023-06-01');
      expect(c.headers['x-organization-uuid']).toBe(ORG);
      expect(c.headers['anthropic-beta']).toContain('ccr-byoc');
    }
    expect(progress.at(-1)).toBe('Exporting Cowork projects (1/1)...');
  });

  it('records a failed session instead of throwing', async () => {
    const { impl } = mockFetch(apiHandler({ failB: true }));
    const data = await fetchCodeSessionsData(ORG, { fetchImpl: impl });
    expect(data.sessions.find(s => s.session.id === 'cse_b').events).toBeNull();
    expect(data.errors).toEqual(['Session "Session/B: two": HTTP 500']);
  });

  it('treats 404 everywhere as nothing to export', async () => {
    const { impl } = mockFetch(() => null);
    const data = await fetchCodeSessionsData(ORG, { fetchImpl: impl });
    expect(data).toEqual({ sessions: [], projects: [], errors: [] });
  });

  it('survives a network failure', async () => {
    const data = await fetchCodeSessionsData(ORG, { fetchImpl: async () => { throw new Error('offline'); } });
    expect(data.sessions).toEqual([]);
    expect(data.errors).toEqual(['Cowork projects: offline', 'Claude Code sessions: offline']);
  });

  it('stops when the cursor repeats', async () => {
    let n = 0;
    const { impl } = mockFetch((url) => {
      if (url.includes('/sessions?')) { n++; return jsonResponse(200, { data: [{ id: `s${n}` }], next_cursor: 'same' }); }
      if (url.includes('/events')) return jsonResponse(200, { data: [] });
      return null;
    });
    const data = await fetchCodeSessionsData(ORG, { fetchImpl: impl });
    expect(n).toBe(2);
    expect(data.sessions).toHaveLength(2);
  });
});

describe('buildCodeSessionsExportFiles', () => {
  it('writes sessions, an index, and one folder per Cowork project', async () => {
    const { impl } = mockFetch(apiHandler());
    const data = await fetchCodeSessionsData(ORG, { fetchImpl: impl });
    const built = buildCodeSessionsExportFiles(data, { exportedAt: '2026-12-17 10:00' });
    const paths = built.files.map(f => f.path);
    expect(paths).toEqual([
      '_claude_code_sessions/README.md',
      '_claude_code_sessions/2026-12-03 Session_B_ two.md',
      '_claude_code_sessions/2026-12-01 Session A.md',
      '_cowork_projects/Project house/threads/cmsg_1.md',
      '_cowork_projects/Project house/agent_log.md',
      '_cowork_projects/Project house/README.md',
      '_cowork_projects/README.md',
    ]);
    expect(built.sessionCount).toBe(2);
    expect(built.projectCount).toBe(1);
    expect(built.isEmpty).toBe(false);

    const file = p => built.files.find(f => f.path === p).content;
    const index = file('_claude_code_sessions/README.md');
    expect(index).toContain('2 sessions, newest first.');
    expect(index.indexOf('Session/B')).toBeLessThan(index.indexOf('Session A'));
    expect(index).toContain('](2026-12-03%20Session_B_%20two.md)');

    const project = file('_cowork_projects/Project house/README.md');
    expect(project).toContain('# Project house');
    expect(project).toContain('Home ideas');
    expect(project).toContain('- Project memory: off');
    expect(project.indexOf('Plan my house')).toBeLessThan(project.indexOf('Hello project'));
    expect(project).toContain('### You, 2026-12-09 09:26 UTC');
    expect(project).toContain('### Claude, 2026-12-09 09:30 UTC');
    expect(project).toContain('- plan.pdf (200 KB)');
    expect(project).toContain('- [Logo concepts](https://claude.ai/code/artifact/x)');
    expect(project).toContain('_Thread with 2 replies: [open](threads/cmsg_1.md)_');
    expect(project).toContain('- [House plan](https://claude.ai/code/artifact/y) _(updated 2026-12-16)_');
    expect(project).toContain('[agent_log.md](agent_log.md)');

    const thread = file('_cowork_projects/Project house/threads/cmsg_1.md');
    expect(thread).toContain('### Member, 2026-12-09 09:28 UTC');
    expect(file('_cowork_projects/Project house/agent_log.md')).toContain('Hello project');

    for (const f of built.files) expect(f.content).not.toMatch(/[\u2013\u2014]/);
  });

  it('lists problems and handles an empty account', () => {
    const empty = buildCodeSessionsExportFiles({ sessions: [], projects: [], errors: [] });
    expect(empty.files).toEqual([]);
    expect(empty.isEmpty).toBe(true);

    const withErr = buildCodeSessionsExportFiles({ sessions: [], projects: [], errors: ['Claude Code sessions: HTTP 500'] });
    expect(withErr.files).toEqual([{ path: '_claude_code_sessions/_problems.md', content: '# Problems during export\n\n- Claude Code sessions: HTTP 500\n' }]);
  });

  it('keeps duplicate session titles apart', () => {
    const s = (id) => ({ session: { id, title: 'Same', created_at: '2026-12-01T00:00:00Z' }, events: [] });
    const built = buildCodeSessionsExportFiles({ sessions: [s('a'), s('b')], projects: [] });
    expect(built.files.map(f => f.path)).toEqual([
      '_claude_code_sessions/README.md',
      '_claude_code_sessions/2026-12-01 Same.md',
      '_claude_code_sessions/2026-12-01 Same_2.md',
    ]);
  });
});

describe('addCodeSessionsToZip', () => {
  it('writes the built files at the zip root', async () => {
    const written = {};
    const zip = { file: (p, c) => { written[p] = c; } };
    const built = await addCodeSessionsToZip(zip, ORG, { data: { sessions: [{ session: { id: 'a', title: 'One' }, events: [] }], projects: [] } });
    expect(built.sessionCount).toBe(1);
    expect(Object.keys(written)).toEqual(['_claude_code_sessions/README.md', '_claude_code_sessions/One.md']);
  });
});
