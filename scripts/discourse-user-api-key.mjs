#!/usr/bin/env node
// -----------------------------------------------------------------------------
// Get a Discourse USER API key (read-only) for the "followed topics" feature.
//
//   1. node scripts/discourse-user-api-key.mjs request https://forum.example.com
//        creates a key pair, prints an authorization URL to open in your browser
//   2. open it, log in, click Authorize: the browser is redirected to
//        discourse://auth_redirect?payload=...   (it cannot open it: that is normal)
//        copy the whole `payload` value from the address bar or the error page
//   3. node scripts/discourse-user-api-key.mjs decrypt "<payload>"
//        prints your API key: paste it in the integration configuration
//
// The private key stays in ./.discourse-key-request.json (mode 600, git-ignored).
// Delete that file when you are done. Never share or commit it.
// -----------------------------------------------------------------------------

import { constants, generateKeyPairSync, privateDecrypt, randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const REQUEST_FILE = '.discourse-key-request.json';
// The default allowed redirect of Discourse (site setting allowed_user_api_auth_redirects).
export const DEFAULT_REDIRECT = 'discourse://auth_redirect';

/** Build the authorization URL and the secrets needed to read the answer. */
export function createKeyRequest(forumUrl, { redirect = DEFAULT_REDIRECT } = {}) {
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
    auth_redirect: redirect,
    padding: 'oaep',
  });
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

async function main([command, argument]) {
  if (command === 'request' && argument) {
    const { url, privateKey, nonce } = createKeyRequest(argument);
    await writeFile(REQUEST_FILE, JSON.stringify({ privateKey, nonce }), { mode: 0o600 });
    await chmod(REQUEST_FILE, 0o600);
    console.log('Open this URL in your browser, log in and click Authorize:\n');
    console.log(url);
    console.log(`\nThen run: node scripts/discourse-user-api-key.mjs decrypt "<payload>"`);
  } else if (command === 'decrypt' && argument) {
    const { privateKey, nonce } = JSON.parse(await readFile(REQUEST_FILE, 'utf8'));
    console.log(decryptPayload(argument, privateKey, nonce));
    console.log(`\nPaste this key in the integration, then delete ${REQUEST_FILE}.`);
  } else {
    console.error(
      'Usage:\n  discourse-user-api-key.mjs request <forum https url>\n  discourse-user-api-key.mjs decrypt "<payload>"',
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
