import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { ForumError, authHeaders, fetchFollowed, fetchPostExcerpt } from '../src/forum.js';
import { MAX_EVENTS_PER_CHECK, UPDATED_TOPIC_TRIGGER, ForumWatcher } from '../src/watcher.js';
import { buildContent, buildFollowedContent, createWidgets } from '../src/widgets.js';
import { normalizeConfig } from '../src/config.js';
import { emptyState } from '../src/state.js';
import { NOW, followed, listOf, tilesOf, tmpStore, topic } from './helpers.js';

const base = {
  forum_url: 'https://forum.test',
  follow_enabled: true,
  api_key: 'k-1',
  my_username: 'me',
};

async function setup(initial, overrides = {}) {
  const gladys = createFakeGladys();
  const store = await tmpStore();
  let list = initial;
  let config = normalizeConfig({ ...base, ...overrides });
  const watcher = new ForumWatcher({
    gladys,
    store,
    getConfig: () => config,
    fetchTopics: async () => [topic(900)],
    fetchFollowed: async () => {
      if (list instanceof Error) throw list;
      return list;
    },
    fetchExcerpt: async (_config, t) => ({ author: 'bob', excerpt: `reply ${t.postsCount}` }),
    now: () => NOW,
  });
  return {
    gladys,
    store,
    watcher,
    set: (v) => (list = v),
    setConfig: (v) => (config = normalizeConfig({ ...base, ...v })),
  };
}

const updates = (t) => t.gladys.fake.sceneEvents.filter((e) => e.key === UPDATED_TOPIC_TRIGGER);

test('the first read of followed topics is a silent baseline', async () => {
  const t = await setup([followed(1, 5), followed(2, 3)]);
  const result = await t.watcher.check();
  assert.deepEqual(result.followed, { enabled: true, ok: true, baseline: true, announced: 0 });
  assert.equal(updates(t).length, 0);
  assert.deepEqual(t.store.state.followed.counts, { 1: 5, 2: 3 });
});

test('new replies fire topic_updated once, with the delta, the excerpt and a link to the last reply', async () => {
  const t = await setup([followed(1, 5)]);
  await t.watcher.check();
  t.set([followed(1, 8)]);
  assert.equal((await t.watcher.check()).followed.announced, 1);
  assert.equal((await t.watcher.check()).followed.announced, 0, 'not announced twice');
  const [event] = updates(t);
  assert.equal(event.data.new_posts, '3');
  assert.equal(event.data.excerpt, 'reply 8');
  assert.equal(event.data.author, 'bob');
  assert.ok(event.data.url.endsWith('/t/topic-1/1/8'));
  for (const value of Object.values(event.data)) assert.equal(typeof value, 'string');
});

test('own replies never notify, but are recorded', async () => {
  const t = await setup([followed(1, 5)]);
  await t.watcher.check();
  t.set([followed(1, 6, { lastPoster: 'Me' })]);
  assert.equal((await t.watcher.check()).followed.announced, 0);
  assert.equal(t.store.state.followed.counts[1], 6);
});

test('a topic seen for the first time after the baseline is recorded silently', async () => {
  const t = await setup([followed(1, 5)]);
  await t.watcher.check();
  t.set([followed(2, 9), followed(1, 5)]);
  assert.equal((await t.watcher.check()).followed.announced, 0);
  t.set([followed(2, 10), followed(1, 5)]);
  assert.equal((await t.watcher.check()).followed.announced, 1);
});

test('an update whose last reply is old is not announced', async () => {
  const t = await setup([followed(1, 5)]);
  await t.watcher.check();
  t.set([followed(1, 6, { lastPostedAt: new Date(NOW - 30 * 86_400_000).toISOString() })]);
  assert.equal((await t.watcher.check()).followed.announced, 0);
});

test('a burst of updates is capped to the newest ones', async () => {
  const initial = Array.from({ length: MAX_EVENTS_PER_CHECK + 4 }, (_, i) => followed(100 + i, 1));
  const t = await setup(initial);
  await t.watcher.check();
  t.set(initial.map((x) => ({ ...x, postsCount: 2 })));
  assert.equal((await t.watcher.check()).followed.announced, MAX_EVENTS_PER_CHECK);
  assert.equal((await t.watcher.check()).followed.announced, 0);
});

test('a failed publication is retried at the next check', async () => {
  const t = await setup([followed(1, 5)]);
  await t.watcher.check();
  t.set([followed(1, 6)]);
  const original = t.gladys.publishSceneEvent.bind(t.gladys);
  t.gladys.publishSceneEvent = async () => {
    throw new Error('boom');
  };
  assert.equal((await t.watcher.check()).followed.announced, 0);
  t.gladys.publishSceneEvent = original;
  assert.equal((await t.watcher.check()).followed.announced, 1);
});

test('a missing excerpt does not block the notification', async () => {
  const t = await setup([followed(1, 5)]);
  t.watcher.excerptFetcher = async () => null;
  await t.watcher.check();
  t.set([followed(1, 6)]);
  await t.watcher.check();
  assert.equal(updates(t)[0].data.excerpt, '');
  assert.equal(updates(t)[0].data.author, 'bob', 'falls back to the last poster of the list');
});

test('a refused key is reported in the connection status, the new topics keep working', async () => {
  const t = await setup(new ForumError('Access refused (HTTP 403): check the API key', 403));
  const result = await t.watcher.check();
  assert.equal(result.ok, true);
  assert.equal(result.followed.ok, false);
  assert.equal(t.gladys.fake.connectionStatus.connected, false);
  assert.match(t.gladys.fake.connectionStatus.message.fr, /Sujets suivis/);
  t.set([followed(1, 5)]);
  await t.watcher.check();
  assert.equal(t.gladys.fake.connectionStatus.connected, true);
});

test('changing the API key starts a new silent baseline', async () => {
  const t = await setup([followed(1, 5)]);
  await t.watcher.check();
  t.setConfig({ api_key: 'k-2' });
  t.set([followed(1, 9)]);
  assert.equal((await t.watcher.check()).followed.baseline, true);
  assert.equal(updates(t).length, 0);
  assert.ok(!JSON.stringify(t.store.state).includes('k-2'), 'the key is never stored');
});

test('the feature is off by default and for RSS feeds', async () => {
  for (const overrides of [{ follow_enabled: false }, { source_type: 'feed' }]) {
    const t = await setup([followed(1, 5)], overrides);
    const result = await t.watcher.check();
    assert.equal(result.followed, undefined);
  }
});

// ---- readers ----------------------------------------------------------------

const json = (body, status = 200, headers = {}) => ({
  ok: status < 400,
  status,
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  text: async () => JSON.stringify(body),
});
const list = {
  users: [{ id: 1, username: 'alice' }],
  topic_list: {
    topics: [
      {
        id: 7,
        title: 'A',
        slug: 'a',
        created_at: '2026-12-01T00:00:00Z',
        last_posted_at: '2026-12-15T10:00:00Z',
        highest_post_number: 12,
        last_poster_username: 'bob',
        posters: [{ user_id: 1 }],
        category_id: 3,
      },
      {
        id: 8,
        title: 'B',
        slug: 'b',
        created_at: '2026-12-02T00:00:00Z',
        last_posted_at: '2026-12-16T10:00:00Z',
        posts_count: 4,
        last_poster_username: 'carl',
        posters: [{ user_id: 1 }],
      },
      { id: 9, title: 'bad date', slug: 'c', created_at: 'nope' },
    ],
  },
};

test('auth headers: a user key alone, or an admin key with its username', () => {
  assert.deepEqual(authHeaders({ api_key: 'k' }), { 'User-Api-Key': 'k' });
  assert.deepEqual(authHeaders({ api_key: 'k', api_username: 'u' }), {
    'Api-Key': 'k',
    'Api-Username': 'u',
  });
  assert.deepEqual(authHeaders({ api_key: '' }), {});
});

test('fetchFollowed sends the key, maps the activity and sorts by last activity', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), headers: init.headers, redirect: init.redirect });
    return String(url).includes('categories')
      ? json({ category_list: { categories: [{ id: 3, name: 'Aide' }] } })
      : json(list);
  };
  const topics = await fetchFollowed(normalizeConfig(base), { fetchImpl });
  assert.deepEqual(
    topics.map((t) => t.id),
    ['8', '7'],
    'the invalid date is dropped, newest activity first',
  );
  assert.equal(topics[1].postsCount, 12);
  assert.equal(topics[1].lastPoster, 'bob');
  assert.equal(topics[1].category, 'Aide');
  const call = seen.find((c) => c.url.includes('/filter.json'));
  assert.ok(call.url.includes('in%3Awatching%2Ctracking'));
  assert.equal(call.headers['User-Api-Key'], 'k-1');
  assert.equal(call.redirect, 'manual', 'an authenticated request never follows a redirect');
  assert.ok(
    !seen.find((c) => c.url.includes('categories')).headers['User-Api-Key'],
    'public requests carry no key',
  );
});

test('fetchFollowed falls back to the state lists on an older Discourse', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    if (String(url).includes('categories')) return json({});
    if (String(url).includes('/filter.json')) return json({}, 404);
    return json(list);
  };
  const topics = await fetchFollowed(normalizeConfig(base), { fetchImpl });
  assert.equal(topics.length, 2, 'duplicates between the two lists are merged');
  assert.ok(
    urls.some((u) => u.includes('state=watching')) &&
      urls.some((u) => u.includes('state=tracking')),
  );
});

test('fetchFollowed refuses to send a key without https, without key, or to a redirect', async () => {
  await assert.rejects(
    fetchFollowed(normalizeConfig({ ...base, forum_url: 'http://forum.test' }), {
      fetchImpl: async () => json({}),
    }),
    /https/,
  );
  await assert.rejects(
    fetchFollowed(normalizeConfig({ ...base, api_key: '' }), { fetchImpl: async () => json({}) }),
    /API key/,
  );
  const redirect = async (url) =>
    String(url).includes('categories')
      ? json({})
      : json({}, 302, { location: 'https://evil.test/' });
  await assert.rejects(
    fetchFollowed(normalizeConfig(base), { fetchImpl: redirect }),
    /redirects to https:\/\/evil\.test/,
  );
  const refused = async (url) => (String(url).includes('categories') ? json({}) : json({}, 403));
  await assert.rejects(
    fetchFollowed(normalizeConfig(base), { fetchImpl: refused }),
    /Access refused \(HTTP 403\)/,
  );
});

test('fetchPostExcerpt returns the last reply, or null on any failure', async () => {
  const topicJson = {
    post_stream: {
      posts: [
        { post_number: 11, username: 'x', cooked: '<p>old</p>' },
        { post_number: 12, username: 'bob', cooked: '<p>Salut <b>tous</b> &amp; merci</p>' },
      ],
    },
  };
  const ok = await fetchPostExcerpt(
    normalizeConfig(base),
    { id: '7', postsCount: 12 },
    { fetchImpl: async () => json(topicJson) },
  );
  assert.deepEqual(ok, { author: 'bob', excerpt: 'Salut tous & merci' });
  assert.equal(
    await fetchPostExcerpt(
      normalizeConfig(base),
      { id: '7', postsCount: 99 },
      { fetchImpl: async () => json(topicJson) },
    ),
    null,
  );
  assert.equal(
    await fetchPostExcerpt(
      normalizeConfig(base),
      { id: '7', postsCount: 12 },
      { fetchImpl: async () => json({}, 500) },
    ),
    null,
  );
});

// ---- widget -----------------------------------------------------------------

test('the followed widget is a valid card-list, or an explicit text', async () => {
  const t = await setup([
    followed(1, 5),
    followed(2, 3, { lastPostedAt: new Date(NOW - 5 * 86_400_000).toISOString() }),
  ]);
  await t.watcher.check();
  const content = buildFollowedContent({
    config: normalizeConfig(base),
    state: t.store.state,
    now: NOW,
  });
  assert.deepEqual(validateWidgetContent(content), []);
  const list1 = listOf(content);
  assert.ok(list1.items[0].links[0].url.endsWith('/t/topic-1/1/5'));
  assert.equal(list1.items[0].badge.color, 'success');
  assert.equal(list1.items[1].badge.color, 'success', 'a reply stays marked whatever its age');
  for (const [config, state, error] of [
    [normalizeConfig({ ...base, follow_enabled: false }), t.store.state, null],
    [
      normalizeConfig(base),
      { ...t.store.state, followed: { ...t.store.state.followed, latest: [] } },
      'x',
    ],
    [
      normalizeConfig(base),
      { ...t.store.state, followed: { ...t.store.state.followed, latest: [] } },
      null,
    ],
  ]) {
    const c = buildFollowedContent({ config, state, error, now: NOW });
    assert.deepEqual(validateWidgetContent(c), []);
    assert.equal(c.components[0].type, 'text');
  }
});

test('the followed widget triggers a check on a cold start', async () => {
  const t = await setup([followed(1, 5)]);
  const widgets = createWidgets({
    store: t.store,
    watcher: t.watcher,
    getConfig: () => normalizeConfig(base),
  });
  const content = await widgets.followed_topics.get({ settings: {} });
  assert.equal(listOf(content).type, 'card-list');
});

test('a new topic and a reply are told apart, with the same colors and icons in the tiles', () => {
  const state = {
    ...emptyState(),
    followed: {
      ...emptyState().followed,
      latest: [
        followed(1, 1, { author: 'alice' }), // no reply yet: a new topic
        followed(2, 6, { lastPoster: 'bob', category: 'Général' }), // a reply
        followed(3, 4, { lastPostedAt: new Date(NOW - 5 * 86_400_000).toISOString() }), // old reply
      ],
    },
  };
  const content = buildFollowedContent({ config: normalizeConfig(base), state, now: NOW });
  assert.deepEqual(validateWidgetContent(content), []);

  const [fresh, reply, old] = listOf(content).items;
  assert.equal(fresh.badge.text.fr, 'Nouveau');
  assert.equal(fresh.badge.color, 'info');
  assert.equal(reply.badge.text.fr, 'Réponse');
  assert.equal(reply.badge.color, 'success');
  assert.equal(reply.subtitle.fr, 'Réponse de bob · Général');
  assert.equal(reply.subtitle.en, 'Reply by bob · Général');
  assert.equal(old.badge.color, 'success');

  const [newTile, replyTile] = tilesOf(content);
  assert.deepEqual([newTile.icon, newTile.color, newTile.value], ['plus-circle', 'info', 1]);
  assert.deepEqual(
    [replyTile.icon, replyTile.color, replyTile.value],
    ['corner-down-right', 'success', 1],
  );
  assert.equal(content.components.at(-1).type, 'card-list');
});

test('the main widget is one feed: new topics and replies, newest first, a replied topic once', () => {
  const state = {
    ...emptyState(),
    latest: [
      topic(10, 1), // new, 1 h ago
      topic(11, 30), // new, 30 h ago, replied below
      topic(12, 100),
    ],
    followed: {
      ...emptyState().followed,
      latest: [
        followed(11, 5, { lastPoster: 'bob' }), // reply 12 min ago on topic 11
        followed(20, 3, {
          lastPoster: 'carol',
          lastPostedAt: new Date(NOW - 2 * 3_600_000).toISOString(),
        }),
      ],
    },
  };
  const on = normalizeConfig(base);
  const content = buildContent({ state, config: on, now: NOW });
  assert.deepEqual(validateWidgetContent(content), []);
  const items = listOf(content).items;
  assert.deepEqual(
    items.map((i) => [i.title, i.badge.text.fr]),
    [
      ['Topic 11', 'Réponse'],
      ['Topic 10', 'Nouveau'],
      ['Topic 20', 'Réponse'],
      ['Topic 12', 'Nouveau'],
    ],
  );
  const [newTile, replyTile] = tilesOf(content);
  assert.equal(newTile.value, 1);
  assert.equal(replyTile.value, 2);

  // Not watched: only the new topics, no reply tile.
  const off = buildContent({
    state,
    config: normalizeConfig({ ...base, follow_enabled: false }),
    now: NOW,
  });
  assert.equal(listOf(off).items.length, 3);
  assert.equal(tilesOf(off).length, 1);
});
