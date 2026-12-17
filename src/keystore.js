// -----------------------------------------------------------------------------
// Storage of the user API key obtained with the "Connect" button, in /data
// (files readable by the integration only, mode 600):
//
//   pending-key-request.json  private key + nonce of the request in progress
//                             (valid one hour, deleted once the key is obtained)
//   user-api-key.json         the key, bound to the forum it was issued for
//
// The key is only handed out for that forum: changing the forum URL in the
// configuration never sends it to another site.
// -----------------------------------------------------------------------------

import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createKeyRequest, decryptPayload } from './user-api-key.js';

export const PENDING_TTL_MS = 60 * 60 * 1000;

const originOf = (forumUrl) => {
  try {
    return new URL(forumUrl).origin;
  } catch {
    return null;
  }
};

async function readJson(file) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export class KeyStore {
  constructor(dir = process.env.DATA_DIR ?? '/data', { now = Date.now } = {}) {
    this.dir = dir;
    this.now = now;
    this.keyFile = path.join(dir, 'user-api-key.json');
    this.pendingFile = path.join(dir, 'pending-key-request.json');
    this.stored = null;
  }

  async #write(file, data) {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, file);
  }

  async load() {
    const data = await readJson(this.keyFile);
    this.stored = data?.key && data?.origin ? data : null;
  }

  /** The stored key if it was issued for this forum, otherwise null. */
  keyFor(forumUrl) {
    const origin = originOf(forumUrl);
    return this.stored && origin && this.stored.origin === origin ? this.stored : null;
  }

  /** Start a request: returns the address to open in the browser. */
  async begin(forumUrl) {
    const { url, privateKey, nonce } = createKeyRequest(forumUrl);
    await this.#write(this.pendingFile, {
      origin: originOf(forumUrl),
      privateKey,
      nonce,
      createdAt: this.now(),
    });
    return url;
  }

  /** Decrypt what the forum displayed; keeps the request when the text is wrong, to retry. */
  async complete(payload) {
    const pending = await readJson(this.pendingFile);
    if (!pending?.privateKey) {
      throw new Error('NO_PENDING_REQUEST');
    }
    if (this.now() - pending.createdAt > PENDING_TTL_MS) {
      await rm(this.pendingFile, { force: true });
      throw new Error('NO_PENDING_REQUEST');
    }
    const key = decryptPayload(payload, pending.privateKey, pending.nonce);
    const stored = { origin: pending.origin, key, username: '', savedAt: this.now() };
    await this.#write(this.keyFile, stored);
    await rm(this.pendingFile, { force: true });
    this.stored = stored;
    return stored;
  }

  async setUsername(username) {
    if (!this.stored) return;
    this.stored = { ...this.stored, username };
    await this.#write(this.keyFile, this.stored);
  }

  async clear() {
    this.stored = null;
    await rm(this.keyFile, { force: true });
    await rm(this.pendingFile, { force: true });
  }
}

/**
 * The configuration completed with the key obtained by the "Connect" button, when
 * no key was pasted by hand, and only for the forum the key was issued for.
 */
export function withStoredKey(config, keys) {
  const stored = config.api_key ? null : keys.keyFor(config.forum_url);
  if (!stored) return config;
  return {
    ...config,
    api_key: stored.key,
    api_username: '',
    my_username: config.my_username || stored.username,
  };
}
