// -----------------------------------------------------------------------------
// Discourse USER API key flow (read-only key of the user's own account).
// Shared by the Gladys "Connect" button (src/linking.js) and the command line
// script (scripts/discourse-user-api-key.mjs).
//
// Without `auth_redirect`, the forum displays the encrypted answer ("payload")
// on the page after the user clicks Authorize: the user pastes it back.
// -----------------------------------------------------------------------------

import { constants, generateKeyPairSync, privateDecrypt, randomBytes } from 'node:crypto';

// Redirect allowed by default on Discourse (site setting allowed_user_api_auth_redirects).
// Only used with --redirect: without it, the forum shows the payload on the page.
export const DEFAULT_REDIRECT = 'discourse://auth_redirect';

/**
 * Build the authorization URL and the secrets needed to read the answer.
 * Without `redirect`, Discourse displays the encrypted payload on the page after the click.
 */
export function createKeyRequest(forumUrl, { redirect = null } = {}) {
  const base = new URL(forumUrl);
  if (base.protocol !== 'https:') {
    throw new Error('Use the https URL of the forum');
  }
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const nonce = randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    application_name: 'Gladys Forum Topics',
    client_id: `gladys-forum-topics-${randomBytes(8).toString('hex')}`,
    scopes: 'read',
    public_key: publicKey,
    nonce,
    padding: 'oaep',
  });
  if (redirect) params.set('auth_redirect', redirect);
  const path = base.pathname.replace(/\/+$/, '');
  return { url: `${base.origin}${path}/user-api-key/new?${params}`, privateKey, nonce };
}

/** Decrypt the `payload` returned by Discourse and check its nonce. Returns the API key. */
export function decryptPayload(payload, privateKey, nonce) {
  let text = payload.trim();
  const fromUrl = text.match(/[?&]payload=([^&#\s]+)/);
  if (fromUrl) text = fromUrl[1];
  if (text.includes('%')) text = decodeURIComponent(text);
  // A "+" turned into a space by a URL decoder.
  const encrypted = Buffer.from(text.replace(/ /g, '+').replace(/\s+/g, ''), 'base64');
  let plain;
  try {
    plain = privateDecrypt(
      { key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
      encrypted,
    );
  } catch {
    throw new Error(
      'Could not decrypt the payload (OAEP). If the forum ignored the padding option, decrypt it with: ' +
        'openssl pkeyutl -decrypt -inkey <private key file> -pkeyopt rsa_padding_mode:pkcs1',
    );
  }
  const data = JSON.parse(plain.toString('utf8'));
  if (data.nonce !== nonce) {
    throw new Error('The nonce does not match: this payload is not the answer to your request');
  }
  if (!data.key) {
    throw new Error('The payload holds no key');
  }
  return data.key;
}
