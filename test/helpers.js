import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StateStore } from '../src/state.js';

export const NOW = Date.parse('2026-12-16T12:00:00Z');

export function topic(id, hoursAgo = 1, extra = {}) {
  return {
    id: String(id),
    title: `Topic ${id}`,
    url: `https://forum.test/t/topic-${id}/${id}`,
    category: 'Général',
    author: 'alice',
    createdAt: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    excerpt: '',
    ...extra,
  };
}

export async function tmpStore() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'forum-test-'));
  return new StateStore(dir);
}

export function followed(id, postsCount, extra = {}) {
  return {
    ...topic(id, 5),
    postsCount,
    lastPostedAt: new Date(NOW - 0.2 * 3_600_000).toISOString(),
    lastPoster: 'bob',
    ...extra,
  };
}
