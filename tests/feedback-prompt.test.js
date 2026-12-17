import { describe, it, expect } from 'vitest';
import utils from '../chrome/utils.js';

const { shouldShowFeedbackPrompt, nextFeedbackState, feedbackStoreUrl, FEEDBACK_STATE_KEY, GITHUB_REPO_URL } = utils;

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-17T10:00:00Z');
const daysAgo = (d) => new Date(NOW - d * DAY).toISOString();
const engaged = (extra = {}) => ({ installedAt: daysAgo(10), exportedCount: 12, feedback: {}, ...extra });

describe('shouldShowFeedbackPrompt', () => {
  it('shows for someone who has used the extension for a while', () => {
    expect(shouldShowFeedbackPrompt(engaged(), NOW)).toBe(true);
  });

  it('waits for a few days and a few exports', () => {
    expect(shouldShowFeedbackPrompt(engaged({ installedAt: daysAgo(1) }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ installedAt: undefined }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ exportedCount: 4 }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ exportedCount: 5 }), NOW)).toBe(true);
  });

  it('stays out of the way during and right after a failed export', () => {
    expect(shouldShowFeedbackPrompt(engaged({ exportAllState: { status: 'running' } }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ exportAllState: { status: 'error' } }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ exportAllState: { status: 'stopped' } }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ exportAllState: { status: 'error', seen: true } }), NOW)).toBe(true);
    expect(shouldShowFeedbackPrompt(engaged({ exportAllState: { status: 'done' } }), NOW)).toBe(true);
  });

  it('never asks again after rating, starring or saying no', () => {
    expect(shouldShowFeedbackPrompt(engaged({ feedback: { done: true } }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ feedback: { neverAsk: true } }), NOW)).toBe(false);
  });

  it('respects snoozes and gives up after three', () => {
    expect(shouldShowFeedbackPrompt(engaged({ feedback: { snoozeUntil: daysAgo(-5), snoozeCount: 1 } }), NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt(engaged({ feedback: { snoozeUntil: daysAgo(1), snoozeCount: 1 } }), NOW)).toBe(true);
    expect(shouldShowFeedbackPrompt(engaged({ feedback: { snoozeUntil: daysAgo(1), snoozeCount: 3 } }), NOW)).toBe(false);
  });

  it('handles missing input', () => {
    expect(shouldShowFeedbackPrompt(undefined, NOW)).toBe(false);
    expect(shouldShowFeedbackPrompt({}, NOW)).toBe(false);
  });
});

describe('nextFeedbackState', () => {
  it('ends the prompt on rate or star', () => {
    expect(nextFeedbackState({}, 'rate', NOW)).toMatchObject({ done: true, ratedAt: new Date(NOW).toISOString() });
    expect(nextFeedbackState({}, 'star', NOW)).toMatchObject({ done: true, starredAt: new Date(NOW).toISOString() });
    expect(nextFeedbackState({}, 'never', NOW)).toEqual({ neverAsk: true });
  });

  it('snoozes for 30 days on Not now', () => {
    const s = nextFeedbackState({ viewDays: 2, lastViewAt: daysAgo(1) }, 'later', NOW);
    expect(s.snoozeCount).toBe(1);
    expect(Date.parse(s.snoozeUntil) - NOW).toBe(30 * DAY);
    expect(s.viewDays).toBe(0);
    expect(s.lastViewAt).toBeUndefined();
  });

  it('counts views once per day and backs off when ignored on three days', () => {
    let s = nextFeedbackState({}, 'view', NOW);
    expect(s.viewDays).toBe(1);
    s = nextFeedbackState(s, 'view', NOW + 60 * 60 * 1000); // same day, popup opened again
    expect(s.viewDays).toBe(1);
    s = nextFeedbackState(s, 'view', NOW + 1 * DAY);
    expect(s.viewDays).toBe(2);
    s = nextFeedbackState(s, 'view', NOW + 2 * DAY);
    expect(s.snoozeCount).toBe(1);
    expect(s.viewDays).toBe(0);
    expect(shouldShowFeedbackPrompt(engaged({ feedback: s }), NOW + 2 * DAY)).toBe(false);
  });

  it('does not mutate the input', () => {
    const fb = { viewDays: 1 };
    nextFeedbackState(fb, 'later', NOW);
    expect(fb).toEqual({ viewDays: 1 });
  });
});

describe('feedbackStoreUrl', () => {
  it('links to the right review page per browser', () => {
    expect(feedbackStoreUrl('abcdefghijklmnopabcdefghijklmnop', false)).toBe('https://chromewebstore.google.com/detail/abcdefghijklmnopabcdefghijklmnop/reviews');
    expect(feedbackStoreUrl('{34bb82f0-c047-4c69-bee3-7109585e3948}', true)).toBe('https://addons.mozilla.org/firefox/addon/%7B34bb82f0-c047-4c69-bee3-7109585e3948%7D/reviews/');
  });

  it('exposes the storage key and repo link', () => {
    expect(FEEDBACK_STATE_KEY).toBe('feedbackPrompt');
    expect(GITHUB_REPO_URL).toBe('https://github.com/nvspavankalyanch/clawdkit');
  });
});
