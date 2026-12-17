// -----------------------------------------------------------------------------
// Persistent state, stored in /data (the only writable volume of the sandbox).
//
//   source    which forum the state belongs to ("discourse|https://…")
//   baselined false until the first successful read: that read only records
//             the existing topics, it must never notify
//   seen      ids of the topics already handled (bounded, oldest dropped)
//   latest    the topics the widget shows (bounded)
//   checkedAt ISO date of the last successful read
//   followed  the same idea for the topics followed by the user's account:
//             counts = highest post number already handled, per topic
// -----------------------------------------------------------------------------

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_SEEN = 500;
export const MAX_LATEST = 12;

export function emptyFollowed() {
  // counts: topic id -> highest post number already handled
  return { source: '', baselined: false, counts: {}, latest: [], checkedAt: null };
}

export function emptyState(source = '') {
  return {
    source,
    baselined: false,
    seen: [],
    latest: [],
    checkedAt: null,
    followed: emptyFollowed(),
  };
}

function sanitizeFollowed(raw) {
  const followed = { ...emptyFollowed(), ...(raw && typeof raw === 'object' ? raw : {}) };
  const counts = {};
  for (const [id, count] of Object.entries(followed.counts ?? {}).slice(-MAX_SEEN)) {
    if (Number.isFinite(count)) counts[id] = count;
  }
  followed.counts = counts;
  followed.latest = Array.isArray(followed.latest) ? followed.latest.slice(0, MAX_LATEST) : [];
  return followed;
}

export class StateStore {
  /** @param {string} dir directory holding state.json (default: /data) */
  constructor(dir = process.env.DATA_DIR ?? '/data') {
    this.file = path.join(dir, 'state.json');
    this.state = emptyState();
  }

  async load() {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8'));
      this.state = {
        ...emptyState(),
        ...parsed,
        seen: Array.isArray(parsed.seen) ? parsed.seen.map(String).slice(-MAX_SEEN) : [],
        latest: Array.isArray(parsed.latest) ? parsed.latest.slice(0, MAX_LATEST) : [],
        followed: sanitizeFollowed(parsed.followed),
      };
    } catch {
      // Missing or corrupt file: start clean (the next read is a silent baseline).
      this.state = emptyState();
    }
    return this.state;
  }

  async save() {
    // Write then rename: a crash never leaves a half-written file.
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.state), 'utf8');
    await rename(tmp, this.file);
  }
}
