import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { ForumWatcher } from '../src/watcher.js';
import { buildContent, createWidgets } from '../src/widgets.js';
import { emptyState } from '../src/state.js';
import { normalizeConfig } from '../src/config.js';
import { NOW, tmpStore, topic } from './helpers.js';

const stateWith = (topics) => ({ ...emptyState(), latest: topics, checkedAt: 'x' });

test('the topics list is a valid card-list', () => {
  const topics = [
    topic(1, 2, { excerpt: 'Un extrait', title: 'T'.repeat(120) }),
    topic(2, 48, { category: '', author: '' }),
    topic(3, 1, { url: 'http://insecure.test/t/3' }),
  ];
  const content = buildContent({ state: stateWith(topics), now: NOW });
  assert.deepEqual(validateWidgetContent(content), []);
  const [list] = content.components;
  assert.equal(list.type, 'card-list');
  assert.equal(list.items[0].badge.color, 'info');
  assert.equal(list.items[1].badge, undefined, 'older than a day: no "new" badge');
  assert.equal(list.items[2].links.length, 0, 'http links are not allowed by the core');
  assert.ok(list.items[0].title.length <= 60);
  const summary = content.components[1];
  assert.equal(summary.type, 'status');
  assert.deepEqual(
    [summary.items[0].icon, summary.items[0].color, summary.items[0].value],
    ['plus-circle', 'info', 2],
  );
});

test('max_items bounds the list (1 to 8)', () => {
  const topics = Array.from({ length: 12 }, (_, i) => topic(i + 1, i + 1));
  const count = (max) =>
    buildContent({ state: stateWith(topics), settings: { max_items: max }, now: NOW }).components[0]
      .items.length;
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
  assert.equal(content.components[0].items.length, 2);
});
