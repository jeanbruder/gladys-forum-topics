import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchTopics,
  ForumError,
  fetchDiscourse,
  fetchFeed,
  parseFeed,
  parseForumUrl,
  resetCategoryCache,
} from '../src/forum.js';

beforeEach(() => resetCategoryCache());

const json = (body, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(body),
});
const text = (body, status = 200) => ({ ok: status < 400, status, text: async () => body });

const latest = {
  users: [{ id: 7, username: 'bob' }],
  topic_list: {
    topics: [
      {
        id: 1,
        title: 'old',
        fancy_title: 'Vieux &amp; pinned',
        slug: 'vieux',
        category_id: 3,
        created_at: '2026-01-01T00:00:00Z',
        posters: [{ user_id: 7 }],
        visible: true,
      },
      {
        id: 2,
        title: 'new',
        slug: 'nouveau',
        category_id: 3,
        created_at: '2026-12-15T10:00:00Z',
        posters: [{ user_id: 7 }],
        excerpt: '<p>Hello&nbsp;world</p>',
      },
      {
        id: 3,
        title: 'mp',
        slug: 'mp',
        archetype: 'private_message',
        created_at: '2026-12-15T11:00:00Z',
      },
      { id: 4, title: 'hidden', slug: 'h', visible: false, created_at: '2026-12-15T12:00:00Z' },
    ],
  },
};
const categories = {
  category_list: {
    categories: [{ id: 3, name: 'Aide', subcategory_list: [{ id: 5, name: 'Sub' }] }],
  },
};

function discourseFetch(calls = []) {
  return async (url) => {
    calls.push(String(url));
    if (String(url).includes('/categories.json')) return json(categories);
    return json(latest);
  };
}

test('discourse: topics are normalized, filtered and sorted newest first', async () => {
  const calls = [];
  const topics = await fetchDiscourse('https://forum.test/', { fetchImpl: discourseFetch(calls) });
  assert.deepEqual(
    topics.map((t) => t.id),
    ['2', '1'],
  );
  assert.equal(topics[0].url, 'https://forum.test/t/nouveau/2');
  assert.equal(topics[0].category, 'Aide');
  assert.equal(topics[0].author, 'bob');
  assert.equal(topics[0].excerpt, 'Hello world');
  assert.equal(topics[1].title, 'Vieux & pinned');
  assert.ok(calls[0].startsWith('https://forum.test/latest.json'));
});

test('discourse: a sub-path install is kept', async () => {
  const calls = [];
  await fetchDiscourse('https://example.com/forum/?x=1', { fetchImpl: discourseFetch(calls) });
  assert.ok(calls.some((c) => c.startsWith('https://example.com/forum/latest.json')));
});

test('discourse: the categories endpoint failing does not hide the topics', async () => {
  const fetchImpl = async (url) =>
    String(url).includes('categories') ? text('nope', 500) : json(latest);
  const topics = await fetchDiscourse('https://forum.test', { fetchImpl });
  assert.equal(topics.length, 2);
  assert.equal(topics[0].category, '');
});

test('discourse: errors are explicit', async () => {
  await assert.rejects(
    fetchDiscourse('https://f.test', { fetchImpl: async () => text('<html>', 200) }),
    /Not a Discourse/,
  );
  await assert.rejects(
    fetchDiscourse('https://f.test', { fetchImpl: async () => text('', 429) }),
    /rate limiting/,
  );
  await assert.rejects(
    fetchDiscourse('https://f.test', { fetchImpl: async () => text('', 503) }),
    /HTTP 503/,
  );
  await assert.rejects(
    fetchDiscourse('https://f.test', {
      fetchImpl: async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
      },
    }),
    /ENOTFOUND/,
  );
});

test('the URL must be http(s) without credentials', () => {
  assert.throws(() => parseForumUrl('file:///etc/passwd'), ForumError);
  assert.throws(() => parseForumUrl('not a url'), ForumError);
  assert.throws(() => parseForumUrl('https://user:pw@f.test'), /credentials/);
  assert.equal(parseForumUrl('http://f.test').protocol, 'http:');
});

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>F</title>
<item><title><![CDATA[Premier <sujet> & co]]></title><link>/t/1</link><guid isPermaLink="false">g-1</guid>
 <pubDate>Mon, 14 Dec 2026 08:00:00 +0000</pubDate><dc:creator>carol</dc:creator><category>Aide</category>
 <description>&lt;p&gt;Bonjour &amp;amp; bienvenue&lt;/p&gt;</description></item>
<item><title>Second</title><link>https://f.test/t/2</link><pubDate>Tue, 15 Dec 2026 08:00:00 +0000</pubDate></item>
<item><link>https://f.test/t/3</link></item></channel></rss>`;

test('rss: items are parsed, links resolved, entities and CDATA handled', () => {
  const topics = parseFeed(RSS, 'https://f.test/feed.rss');
  assert.deepEqual(
    topics.map((t) => t.title),
    ['Second', 'Premier & co'],
  );
  const first = topics[1];
  assert.equal(first.id, 'g-1');
  assert.equal(first.url, 'https://f.test/t/1');
  assert.equal(first.author, 'carol');
  assert.equal(first.category, 'Aide');
  assert.equal(first.excerpt, 'Bonjour & bienvenue');
  assert.equal(topics[0].id, 'https://f.test/t/2'); // no guid: the link is the id
});

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom topic</title>
<link rel="alternate" href="https://f.test/t/9"/><link rel="replies" href="https://f.test/r/9"/>
<id>tag:f.test,9</id><published>2026-12-15T09:00:00Z</published><author><name>dave</name></author>
<category term="news" label="Actualités"/><summary>Résumé</summary></entry></feed>`;

test('atom: the alternate link, author name and category label are used', () => {
  const [entry] = parseFeed(ATOM, 'https://f.test/feed');
  assert.equal(entry.url, 'https://f.test/t/9');
  assert.equal(entry.author, 'dave');
  assert.equal(entry.category, 'Actualités');
  assert.equal(entry.id, 'tag:f.test,9');
  assert.equal(entry.createdAt, '2026-12-15T09:00:00.000Z');
});

test('feed: an HTML page is refused', async () => {
  await assert.rejects(
    fetchFeed('https://f.test/', { fetchImpl: async () => text('<html><body>hi</body></html>') }),
    /Not an RSS/,
  );
});

test('discourse: the configured language is asked for, by header and parameter', async () => {
  resetCategoryCache();
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), ...options });
    return String(url).includes('categories') ? json(categories) : json(latest);
  };
  await fetchTopics(
    { source_type: 'discourse', forum_url: 'https://forum.test', language: 'fr' },
    { fetchImpl },
  );
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.url, /[?&]tl=fr$/);
    assert.equal(call.headers['Accept-Language'], 'fr');
    assert.equal(call.redirect, 'follow', 'a language header is not a credential');
  }
});
