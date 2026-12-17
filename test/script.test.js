import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants, publicEncrypt } from 'node:crypto';
import { createKeyRequest, decryptPayload } from '../scripts/discourse-user-api-key.mjs';

function answer(url, key, nonce) {
  const publicKey = new URL(url).searchParams.get('public_key');
  const payload = JSON.stringify({ key, nonce, push: false, api: 4 });
  return publicEncrypt(
    { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
    Buffer.from(payload),
  ).toString('base64');
}

test('the request URL asks for a read-only key with the documented parameters', () => {
  const { url } = createKeyRequest('https://forum.test/');
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://forum.test/user-api-key/new');
  assert.equal(parsed.searchParams.get('scopes'), 'read');
  for (const name of ['application_name', 'client_id', 'nonce', 'public_key']) {
    assert.ok(parsed.searchParams.get(name), name);
  }
  // No redirect by default: the forum then displays the payload on the page.
  assert.equal(parsed.searchParams.has('auth_redirect'), false);
  const withRedirect = new URL(
    createKeyRequest('https://forum.test', { redirect: 'discourse://auth_redirect' }).url,
  );
  assert.equal(withRedirect.searchParams.get('auth_redirect'), 'discourse://auth_redirect');
  assert.throws(() => createKeyRequest('http://forum.test'), /https/);
});

test('the payload round trip returns the key, from the raw value or the whole redirect URL', () => {
  const { url, privateKey, nonce } = createKeyRequest('https://forum.test');
  const payload = answer(url, 'secret-key', nonce);
  assert.equal(decryptPayload(payload, privateKey, nonce), 'secret-key');
  assert.equal(decryptPayload(encodeURIComponent(payload), privateKey, nonce), 'secret-key');
  assert.equal(
    decryptPayload(
      `discourse://auth_redirect?payload=${encodeURIComponent(payload)}`,
      privateKey,
      nonce,
    ),
    'secret-key',
  );
  assert.equal(decryptPayload(payload.replace(/\+/g, ' '), privateKey, nonce), 'secret-key');
  // As displayed by Discourse: base64 broken into lines.
  const wrapped = payload.match(/.{1,60}/g).join('\n');
  assert.equal(decryptPayload(wrapped, privateKey, nonce), 'secret-key');
});

test('a payload with another nonce, or garbage, is refused', () => {
  const { url, privateKey, nonce } = createKeyRequest('https://forum.test');
  assert.throws(() => decryptPayload(answer(url, 'k', 'other'), privateKey, nonce), /nonce/);
  assert.throws(() => decryptPayload('not-a-payload', privateKey, nonce), /decrypt/);
});
