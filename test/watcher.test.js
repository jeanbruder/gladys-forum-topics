import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  ForumWatcher,
  MAX_EVENTS_PER_CHECK,
  NEW_TOPIC_TRIGGER,
  toEventData,
} from '../src/watcher.js';
import { normalizeConfig } from '../src/config.js';
import { NOW, tmpStore, topic } from './helpers.js';

async function setup(initial) {
  const gladys = createFakeGladys();
  const store = await tmpStore();
  let topics = initial;
  let config = normalizeConfig({ forum_url: 'https://forum.test' });
  const watcher = new ForumWatcher({
    gladys,
    store,
    getConfig: () => config,
    fetchTopics: async () => {
      if (topics instanceof Error) throw topics;
      return topics;
    },
    now: () => NOW,
  });
  return {
    gladys,
    store,
    watcher,
    set: (value) => {
      topics = value;
    },
    setConfig: (value) => {
      config = normalizeConfig(value);
    },
  };
}

test('the first read is a silent baseline', async () => {
  const t = await setup([topic(1), topic(2)]);
  const result = await t.watcher.check();
  assert.deepEqual(result, { ok: true, baseline: true, announced: 0 });
  assert.equal(t.gladys.fake.sceneEvents.length, 0);
  assert.deepEqual(t.store.state.seen.sort(), ['1', '2']);
});

test('a new topic fires the trigger once, with a flat payload', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  t.set([topic(2, 0.5), topic(1)]);
  assert.equal((await t.watcher.check()).announced, 1);
  assert.equal((await t.watcher.check()).announced, 0, 'not announced twice');
  assert.equal(t.gladys.fake.sceneEvents.length, 1);
  const [event] = t.gladys.fake.sceneEvents;
  assert.equal(event.key, NEW_TOPIC_TRIGGER);
  assert.equal(event.data.title, 'Topic 2');
  assert.equal(event.data.author, 'alice');
  for (const value of Object.values(event.data)) assert.equal(typeof value, 'string');
});

test('several new topics are announced oldest first', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  t.set([topic(4, 1), topic(3, 2), topic(2, 3), topic(1)]);
  await t.watcher.check();
  assert.deepEqual(
    t.gladys.fake.sceneEvents.map((e) => e.data.id),
    ['2', '3', '4'],
  );
});

test('an old topic that reappears is not announced', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  t.set([topic(99, 24 * 30), topic(1)]); // a month old (unpinned, un-archived…)
  assert.equal((await t.watcher.check()).announced, 0);
  assert.ok(t.store.state.seen.includes('99'));
});

test('a burst is capped to the newest topics', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  const burst = Array.from({ length: MAX_EVENTS_PER_CHECK + 5 }, (_, i) =>
    topic(100 + i, 1 + i * 0.1),
  );
  t.set([...burst, topic(1)]);
  const result = await t.watcher.check();
  assert.equal(result.announced, MAX_EVENTS_PER_CHECK);
  assert.equal((await t.watcher.check()).announced, 0, 'the skipped ones are not announced later');
});

test('a failed publication is retried at the next check', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  t.set([topic(2, 0.5), topic(1)]);
  const original = t.gladys.publishSceneEvent.bind(t.gladys);
  t.gladys.publishSceneEvent = async () => {
    throw new Error('boom');
  };
  assert.equal((await t.watcher.check()).announced, 0);
  t.gladys.publishSceneEvent = original;
  assert.equal((await t.watcher.check()).announced, 1);
});

test('an unreachable forum reports the status and keeps the cache', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  t.set(new Error('Forum unreachable: ENOTFOUND'));
  const result = await t.watcher.check();
  assert.equal(result.ok, false);
  assert.equal(t.gladys.fake.connectionStatus.connected, false);
  assert.match(t.gladys.fake.connectionStatus.message.fr, /injoignable/);
  assert.equal(t.store.state.latest.length, 1);
  t.set([topic(1)]);
  await t.watcher.check();
  assert.equal(t.gladys.fake.connectionStatus.connected, true);
});

test('changing the forum starts a new silent baseline', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  t.setConfig({ forum_url: 'https://other.test' });
  t.set([topic(50), topic(51)]);
  assert.equal((await t.watcher.check()).baseline, true);
  assert.equal(t.gladys.fake.sceneEvents.length, 0);
});

test('the state survives a restart: no replay of already seen topics', async () => {
  const t = await setup([topic(1), topic(2)]);
  await t.watcher.check();
  await t.store.load(); // what a restart does
  const result = await t.watcher.check();
  assert.deepEqual(result, { ok: true, baseline: false, announced: 0 });
});

test('the widget is nudged when the list changes', async () => {
  const t = await setup([topic(1)]);
  await t.watcher.check();
  assert.deepEqual(t.gladys.fake.widgetRefreshes, ['latest_topics']);
});

test('event payloads respect the SDK limits', () => {
  const data = toEventData(topic(1, 1, { title: 'x'.repeat(2000), excerpt: 'y'.repeat(5000) }));
  assert.ok(data.title.length <= 300 && data.excerpt.length <= 300);
});

test('a new topic without excerpt gets the one of its first post, anonymously', async () => {
  const t = await setup([topic(1)]);
  const asked = [];
  t.watcher.excerptFetcher = async (config, target) => {
    asked.push([config.api_key, target.postsCount]);
    return { author: 'alice', excerpt: 'Bonjour à tous' };
  };
  t.setConfig({ forum_url: 'https://forum.test', api_key: 'secret' });
  await t.watcher.check();
  t.set([topic(2, 0.5), topic(1)]);
  await t.watcher.check();
  assert.equal(t.gladys.fake.sceneEvents[0].data.excerpt, 'Bonjour à tous');
  assert.deepEqual(asked, [['', 1]]);
});

test('an unreadable first post does not block the new topic', async () => {
  const t = await setup([topic(1)]);
  t.watcher.excerptFetcher = async () => null;
  await t.watcher.check();
  t.set([topic(2, 0.5), topic(1)]);
  assert.equal((await t.watcher.check()).announced, 1);
  assert.equal(t.gladys.fake.sceneEvents[0].data.excerpt, '');
});
