import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ForumWatcher } from '../src/watcher.js';
import { buildContent, createWidgets } from '../src/widgets.js';
import { emptyState } from '../src/state.js';
import { normalizeConfig } from '../src/config.js';
import { NOW, listOf, tmpStore, tilesOf, topic } from './helpers.js';

const stateWith = (topics) => ({ ...emptyState(), latest: topics, checkedAt: 'x' });

test('the topics list is a valid card-list', () => {
  const topics = [
    topic(1, 2, { excerpt: 'Un extrait', title: 'T'.repeat(120) }),
    topic(2, 48, { category: '', author: '' }),
    topic(3, 1, { url: 'http://insecure.test/t/3' }),
  ];
  const content = buildContent({ state: stateWith(topics), now: NOW });
  assert.deepEqual(validateWidgetContent(content), []);
  const list = listOf(content);
  assert.equal(list.type, 'card-list');
  // Newest first: topic 3 (1 h), topic 1 (2 h), topic 2 (48 h).
  const [insecure, long, old] = list.items;
  assert.equal(long.badge.color, 'info');
  assert.equal(old.badge.text.fr, 'Nouveau', 'every new topic is marked, whatever its age');
  assert.equal(insecure.links.length, 0, 'http links are not allowed by the core');
  assert.ok(long.title.length <= 60);
  const [tile, ...others] = tilesOf(content);
  assert.deepEqual([tile.icon, tile.color, tile.value], ['plus-circle', 'info', 2]);
  assert.equal(others.length, 0, 'no reply tile when followed topics are not watched');
});

test('max_items bounds the list (1 to 8)', () => {
  const topics = Array.from({ length: 12 }, (_, i) => topic(i + 1, i + 1));
  const count = (max) =>
    buildContent({
      state: stateWith(topics),
      settings: { max_items: max },
      now: NOW,
    }).components.find((c) => c.type === 'card-list').items.length;
  assert.equal(count(3), 3);
  assert.equal(count(50), 8);
  assert.equal(count(0), 1);
  assert.equal(count(undefined), 5);
});

test('an empty cache renders a valid text, with the error when the forum is down', () => {
  for (const lastError of [null, 'ENOTFOUND']) {
    const content = buildContent({ state: emptyState(), lastError });
    assert.deepEqual(validateWidgetContent(content), []);
    assert.equal(content.components[0].type, 'text');
  }
});

test('a cold start triggers one check instead of an empty card', async () => {
  const gladys = createFakeGladys();
  const store = await tmpStore();
  const watcher = new ForumWatcher({
    gladys,
    store,
    getConfig: () => normalizeConfig(),
    now: () => NOW,
    fetchTopics: async () => [topic(1), topic(2)],
  });
  const widgets = createWidgets({ store, watcher });
  const content = await widgets.latest_topics.get({ settings: {} });
  assert.equal(listOf(content).items.length, 2);
});
