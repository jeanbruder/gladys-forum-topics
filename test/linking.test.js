import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { constants, publicEncrypt } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { KeyStore, PENDING_TTL_MS, withStoredKey } from '../src/keystore.js';
import { createLinking } from '../src/linking.js';
import { normalizeConfig } from '../src/config.js';

const FORUM = 'https://forum.test';

function answer(url, key, nonce) {
  const publicKey = new URL(url).searchParams.get('public_key');
  const payload = JSON.stringify({ key, nonce, push: false, api: 4 });
  // As displayed by Discourse: base64 broken into lines.
  return publicEncrypt(
    { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
    Buffer.from(payload),
  )
    .toString('base64')
    .match(/.{1,60}/g)
    .join('\n');
}

async function setup(configOverrides = {}, { username = 'jean_bruder' } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'keys-test-'));
  let clock = Date.parse('2026-12-17T10:00:00Z');
  const keys = new KeyStore(dir, { now: () => clock });
  const config = normalizeConfig({ forum_url: FORUM, ...configOverrides });
  const calls = [];
  const watcher = { check: async () => ({ ok: true, followed: { ok: true } }) };
  const fetchImpl = async (url, options) => {
    calls.push({ url, headers: options.headers });
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => JSON.stringify(username ? { current_user: { username } } : {}),
    };
  };
  const linking = createLinking({ keys, watcher, getConfig: () => config, fetchImpl });
  return { dir, keys, linking, calls, advance: (ms) => (clock += ms) };
}

test('the Connect button returns an authorization page asking for a read-only key', async () => {
  const { linking, dir } = await setup();
  const url = new URL(await linking.authorizeUrl());
  assert.equal(url.origin + url.pathname, `${FORUM}/user-api-key/new`);
  assert.equal(url.searchParams.get('scopes'), 'read');
  assert.equal(url.searchParams.has('auth_redirect'), false);
  const mode = (await stat(path.join(dir, 'pending-key-request.json'))).mode & 0o777;
  assert.equal(mode, 0o600);
});

test('Connect is refused for a feed and for a non-https forum', async () => {
  await assert.rejects((await setup({ source_type: 'feed' })).linking.authorizeUrl(), /Discourse/);
  await assert.rejects(
    (await setup({ forum_url: 'http://forum.test' })).linking.authorizeUrl(),
    /https/,
  );
});

test('pasting the code stores the key, finds the username and removes the request', async () => {
  const { linking, keys, dir, calls } = await setup({ follow_enabled: true });
  const url = await linking.authorizeUrl();
  const pending = JSON.parse(await readFile(path.join(dir, 'pending-key-request.json'), 'utf8'));
  const message = await linking.link({ payload: answer(url, 'secret-key', pending.nonce) });
  assert.match(message.fr, /jean_bruder/);
  assert.equal(keys.keyFor(FORUM).key, 'secret-key');
  assert.equal(keys.keyFor(FORUM).username, 'jean_bruder');
  assert.equal(calls[0].headers['User-Api-Key'], 'secret-key');
  await assert.rejects(readFile(path.join(dir, 'pending-key-request.json')), /ENOENT/);

  // Survives a restart.
  const again = new KeyStore(dir);
  await again.load();
  assert.equal(again.keyFor(FORUM).key, 'secret-key');
});

test('the key is never handed out for another forum', async () => {
  const { linking, keys, dir } = await setup();
  const url = await linking.authorizeUrl();
  const { nonce } = JSON.parse(await readFile(path.join(dir, 'pending-key-request.json'), 'utf8'));
  await linking.link({ payload: answer(url, 'secret-key', nonce) });
  assert.ok(keys.keyFor('https://forum.test/sub/path'));
  assert.equal(keys.keyFor('https://evil.test'), null);
  assert.equal(keys.keyFor('not a url'), null);
});

test('a wrong code keeps the request so the user can paste again', async () => {
  const { linking, keys, dir } = await setup();
  const url = await linking.authorizeUrl();
  await assert.rejects(linking.link({ payload: 'garbage' }), /decrypt/);
  const { nonce } = JSON.parse(await readFile(path.join(dir, 'pending-key-request.json'), 'utf8'));
  await linking.link({ payload: answer(url, 'k', nonce) });
  assert.equal(keys.keyFor(FORUM).key, 'k');
});

test('without a request, or after one hour, the user is told to click Connect first', async () => {
  const { linking, advance } = await setup();
  await assert.rejects(linking.link({ payload: 'x' }), /Connecter/);
  const url = await linking.authorizeUrl();
  advance(PENDING_TTL_MS + 1);
  await assert.rejects(linking.link({ payload: answer(url, 'k', 'n') }), /Connecter/);
});

test('the username lookup is best effort and unlinking deletes everything', async () => {
  const { linking, keys, dir } = await setup({}, { username: null });
  const url = await linking.authorizeUrl();
  const { nonce } = JSON.parse(await readFile(path.join(dir, 'pending-key-request.json'), 'utf8'));
  const message = await linking.link({ payload: answer(url, 'k', nonce) });
  assert.match(message.en, /turn on/);
  assert.equal(keys.keyFor(FORUM).username, '');
  await linking.unlink();
  assert.equal(keys.keyFor(FORUM), null);
  await assert.rejects(readFile(path.join(dir, 'user-api-key.json')), /ENOENT/);
});

test('the stored key completes the configuration, unless a key was pasted or the forum changed', async () => {
  const { linking, keys, dir } = await setup();
  const url = await linking.authorizeUrl();
  const { nonce } = JSON.parse(await readFile(path.join(dir, 'pending-key-request.json'), 'utf8'));
  await linking.link({ payload: answer(url, 'stored', nonce) });

  const base = normalizeConfig({ forum_url: FORUM, api_username: 'admin' });
  const merged = withStoredKey(base, keys);
  assert.equal(merged.api_key, 'stored');
  assert.equal(merged.api_username, '', 'a user key is never sent with an admin username');
  assert.equal(merged.my_username, 'jean_bruder');
  assert.equal(withStoredKey({ ...base, my_username: 'me' }, keys).my_username, 'me');
  assert.equal(withStoredKey({ ...base, api_key: 'pasted' }, keys).api_key, 'pasted');
  assert.equal(withStoredKey({ ...base, forum_url: 'https://other.test' }, keys).api_key, '');
});
