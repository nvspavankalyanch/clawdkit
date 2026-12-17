import { describe, it, expect } from 'vitest';
import utils from '../chrome/utils.js';

const { describeExportAllState, exportAllPercent, EXPORT_ALL_STATE_KEY } = utils;

const NOW = Date.parse('2026-12-17T10:00:00Z');
const minutesAgo = (m) => new Date(NOW - m * 60 * 1000).toISOString();

describe('exportAllPercent', () => {
  it('reports chat progress, capped below 100 while running', () => {
    expect(exportAllPercent({ status: 'running', phase: 'chats', current: 50, total: 200 })).toBe(25);
    expect(exportAllPercent({ status: 'running', phase: 'chats', current: 200, total: 200 })).toBe(99);
  });

  it('has no percent outside the chat phase or without a total', () => {
    expect(exportAllPercent({ status: 'running', phase: 'zip', current: 5, total: 10 })).toBeNull();
    expect(exportAllPercent({ status: 'running', phase: 'chats', current: 0, total: 0 })).toBeNull();
    expect(exportAllPercent({ status: 'done', phase: 'chats', current: 10, total: 10 })).toBeNull();
    expect(exportAllPercent(null)).toBeNull();
  });
});

describe('describeExportAllState', () => {
  it('uses a stable storage key', () => {
    expect(EXPORT_ALL_STATE_KEY).toBe('exportAllState');
  });

  it('shows the live message and tells the user the popup can close', () => {
    const info = describeExportAllState({ status: 'running', phase: 'chats', message: 'Exporting chats (12/40)...' }, NOW);
    expect(info.running).toBe(true);
    expect(info.type).toBe('info');
    expect(info.text).toContain('Exporting chats (12/40)...');
    expect(info.text).toContain('You can close this popup');
    expect(info.text).toContain('Keep that tab open');
  });

  it('reports a recent clean finish as success', () => {
    const info = describeExportAllState({ status: 'done', count: 12, finishedAt: minutesAgo(2) }, NOW);
    expect(info.running).toBe(false);
    expect(info.type).toBe('success');
    expect(info.text).toContain('12 conversations exported');
    expect(describeExportAllState({ status: 'done', count: 1, finishedAt: minutesAgo(1) }, NOW).text).toContain('1 conversation exported');
  });

  it('shows warnings, stops and errors', () => {
    const warn = describeExportAllState({ status: 'done', count: 3, warnings: 'Stopped early: 3 of 10 chats were exported.', finishedAt: minutesAgo(1) }, NOW);
    expect(warn.type).toBe('info');
    expect(warn.text).toContain('Stopped early');

    const stopped = describeExportAllState({ status: 'stopped', message: 'The claude.ai tab running it was closed.', finishedAt: minutesAgo(1) }, NOW);
    expect(stopped.type).toBe('error');
    expect(stopped.text).toContain('Export All stopped at');
    expect(stopped.text).toContain('was closed');

    const failed = describeExportAllState({ status: 'error', error: 'Failed to fetch conversations: 403', finishedAt: minutesAgo(1) }, NOW);
    expect(failed.type).toBe('error');
    expect(failed.text).toContain('Failed to fetch conversations: 403');
  });

  it('forgets results after ten minutes and ignores junk', () => {
    expect(describeExportAllState({ status: 'done', count: 5, finishedAt: minutesAgo(11) }, NOW)).toBeNull();
    expect(describeExportAllState({ status: 'error', updatedAt: minutesAgo(3) }, NOW).type).toBe('error');
    expect(describeExportAllState({ status: 'done' }, NOW)).toBeNull();
    expect(describeExportAllState(null, NOW)).toBeNull();
    expect(describeExportAllState('running', NOW)).toBeNull();
  });

  it('never uses en or em dashes', () => {
    const states = [
      { status: 'running', message: 'x' },
      { status: 'done', count: 2, finishedAt: minutesAgo(1) },
      { status: 'stopped', finishedAt: minutesAgo(1) },
      { status: 'error', finishedAt: minutesAgo(1) },
    ];
    for (const s of states) expect(describeExportAllState(s, NOW).text).not.toMatch(/[\u2013\u2014]/);
  });
});
