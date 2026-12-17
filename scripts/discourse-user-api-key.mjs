#!/usr/bin/env node
// -----------------------------------------------------------------------------
// Get a Discourse USER API key (read-only) for the "followed topics" feature.
//
//   1. node scripts/discourse-user-api-key.mjs request https://forum.example.com
//        creates a key pair, prints an authorization URL to open in your browser
//   2. open it, log in, click Authorize: the forum displays a block of text
//        (the encrypted "payload"): copy all of it
//        (with the --redirect option, the forum redirects to discourse://auth_redirect?payload=...
//        instead, which a browser cannot open: read the payload in the developer tools)
//   3. node scripts/discourse-user-api-key.mjs decrypt "<payload>"
//        prints your API key: paste it in the integration configuration
//
// The private key stays in ./.discourse-key-request.json (mode 600, git-ignored).
// Delete that file when you are done. Never share or commit it.
// -----------------------------------------------------------------------------

import { chmod, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { DEFAULT_REDIRECT, createKeyRequest, decryptPayload } from '../src/user-api-key.js';

export const REQUEST_FILE = '.discourse-key-request.json';
export { DEFAULT_REDIRECT, createKeyRequest, decryptPayload };

async function main(args) {
  const useRedirect = args.includes('--redirect');
  const [command, argument] = args.filter((arg) => arg !== '--redirect');
  if (command === 'request' && argument) {
    const { url, privateKey, nonce } = createKeyRequest(argument, {
      redirect: useRedirect ? DEFAULT_REDIRECT : null,
    });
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
      'Usage:\n  discourse-user-api-key.mjs request <forum https url> [--redirect]\n  discourse-user-api-key.mjs decrypt "<payload>"',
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
