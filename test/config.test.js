import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, normalizeConfig } from '../src/config.js';

test('defaults apply to an empty config', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
});

test('types are forced and bounded', () => {
  const config = normalizeConfig({
    source_type: 'feed',
    forum_url: '  https://f.test/rss ',
    poll_interval_minutes: '0',
  });
  assert.equal(config.source_type, 'feed');
  assert.equal(config.forum_url, 'https://f.test/rss');
  assert.equal(config.poll_interval_minutes, 1);
  assert.equal(normalizeConfig({ poll_interval_minutes: 99999 }).poll_interval_minutes, 1440);
  assert.equal(normalizeConfig({ poll_interval_minutes: 'abc' }).poll_interval_minutes, 5);
  assert.equal(normalizeConfig({ source_type: 'weird' }).source_type, 'discourse');
  assert.equal(normalizeConfig({ forum_url: '' }).forum_url, DEFAULT_CONFIG.forum_url);
});
