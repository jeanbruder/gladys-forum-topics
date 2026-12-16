// -----------------------------------------------------------------------------
// Forum readers: Discourse JSON API and RSS / Atom feeds.
//
// Both return the same normalized topic:
//   { id, title, url, category, author, createdAt (ISO 8601), excerpt }
// -----------------------------------------------------------------------------

import { clip, decodeEntities, toPlainText } from './text.js';

const FETCH_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'GladysForumTopics/1.0 (+Gladys Assistant external integration)';
const CATEGORY_CACHE_MS = 60 * 60 * 1000;

/** Thrown for any failure the user can act on (bad URL, HTTP error, bad payload). */
export class ForumError extends Error {}

/**
 * Validate the configured URL. Only http(s) is accepted: the integration never
 * reads local files or other schemes.
 * @param {string} raw
 * @returns {URL}
 */
export function parseForumUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    throw new ForumError(`Invalid forum URL: ${raw}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ForumError(`Unsupported URL scheme: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new ForumError('The forum URL must not contain credentials');
  }
  return url;
}

async function fetchText(url, fetchImpl, accept) {
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'follow',
    });
  } catch (err) {
    throw new ForumError(`Forum unreachable: ${err?.cause?.code ?? err?.message ?? err}`);
  }
  if (response.status === 429) {
    throw new ForumError('The forum is rate limiting requests (HTTP 429), will retry later');
  }
  if (!response.ok) {
    throw new ForumError(`The forum answered HTTP ${response.status}`);
  }
  const body = await response.text();
  if (body.length > MAX_BODY_BYTES) {
    throw new ForumError('The forum answer is too large');
  }
  return body;
}

// ----------------------------- Discourse --------------------------------------

function discourseBase(url) {
  // Keep a sub-path install (https://example.com/forum) but drop query / hash.
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** Category id -> name, fetched at most once an hour; best effort. */
const categoryCache = new Map();

async function discourseCategories(base, fetchImpl, now) {
  const cached = categoryCache.get(base);
  if (cached && now - cached.at < CATEGORY_CACHE_MS) {
    return cached.names;
  }
  const names = new Map(cached?.names ?? []);
  try {
    const data = JSON.parse(
      await fetchText(`${base}/categories.json`, fetchImpl, 'application/json'),
    );
    const walk = (list) => {
      for (const category of list ?? []) {
        names.set(category.id, category.name);
        walk(category.subcategory_list);
      }
    };
    walk(data?.category_list?.categories);
  } catch {
    // Categories are decoration: a failure must not hide the topics.
  }
  categoryCache.set(base, { at: now, names });
  return names;
}

/** Test helper. */
export function resetCategoryCache() {
  categoryCache.clear();
}

/**
 * Read the latest topics of a Discourse forum, newest created first.
 * @param {string} forumUrl base URL of the forum
 */
export async function fetchDiscourse(forumUrl, { fetchImpl = fetch, now = Date.now() } = {}) {
  const base = discourseBase(parseForumUrl(forumUrl));
  const body = await fetchText(`${base}/latest.json?order=created`, fetchImpl, 'application/json');
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    throw new ForumError('Not a Discourse forum: /latest.json did not return JSON');
  }
  const rawTopics = data?.topic_list?.topics;
  if (!Array.isArray(rawTopics)) {
    throw new ForumError('Not a Discourse forum: unexpected /latest.json payload');
  }
  const users = new Map((data.users ?? []).map((user) => [user.id, user.username]));
  const categories = await discourseCategories(base, fetchImpl, now);

  return rawTopics
    .filter((topic) => topic.archetype !== 'private_message' && topic.visible !== false)
    .map((topic) => ({
      id: String(topic.id),
      title: toPlainText(topic.fancy_title ?? topic.title),
      url: `${base}/t/${encodeURIComponent(topic.slug ?? 'topic')}/${topic.id}`,
      category: categories.get(topic.category_id) ?? '',
      // The first poster is the original poster.
      author: users.get(topic.posters?.[0]?.user_id) ?? '',
      createdAt: new Date(topic.created_at).toISOString(),
      excerpt: toPlainText(topic.excerpt ?? ''),
    }))
    .filter((topic) => topic.title && !Number.isNaN(Date.parse(topic.createdAt)))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

// ----------------------------- RSS / Atom -------------------------------------

function firstTag(block, names) {
  for (const name of names) {
    const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
    if (match) {
      const inner = match[1].trim();
      const cdata = inner.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
      return cdata ? cdata[1] : decodeEntities(inner);
    }
  }
  return '';
}

function atomLink(block) {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)].map((m) => m[1]);
  const pick = links.find((attrs) => /rel=["']alternate["']/i.test(attrs)) ?? links[0];
  return pick?.match(/href=["']([^"']+)["']/i)?.[1] ?? '';
}

function atomCategory(block) {
  const attrs = block.match(/<category\b([^>]*)>/i)?.[1] ?? '';
  // `label` is the human readable name, `term` the machine one.
  return (
    attrs.match(/label=["']([^"']+)["']/i)?.[1] ?? attrs.match(/term=["']([^"']+)["']/i)?.[1] ?? ''
  );
}

function resolveLink(rawLink, baseUrl) {
  try {
    return rawLink ? new URL(decodeEntities(rawLink), baseUrl).toString() : '';
  } catch {
    return '';
  }
}

/**
 * Parse an RSS 2.0 or Atom document. Tolerant on purpose: forums publish all
 * kinds of feeds. Items are returned newest first.
 * @param {string} xml
 * @param {string} baseUrl used to resolve relative links
 */
export function parseFeed(xml, baseUrl) {
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = [
    ...xml.matchAll(isAtom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi),
  ].map((m) => m[0]);
  if (blocks.length === 0 && !/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) {
    throw new ForumError('Not an RSS / Atom feed');
  }

  const topics = [];
  for (const block of blocks) {
    const title = toPlainText(firstTag(block, ['title']));
    const rawLink = isAtom ? atomLink(block) : toPlainText(firstTag(block, ['link']));
    const url = resolveLink(rawLink, baseUrl);
    const id = toPlainText(firstTag(block, isAtom ? ['id'] : ['guid', 'id'])) || url || title;
    const rawDate = toPlainText(firstTag(block, ['pubDate', 'published', 'updated', 'dc:date']));
    const time = Date.parse(rawDate);
    const author = toPlainText(
      firstTag(block, ['dc:creator', 'author']).replace(/<name>([\s\S]*?)<\/name>/i, '$1'),
    );
    const category = isAtom ? atomCategory(block) : toPlainText(firstTag(block, ['category']));
    const excerpt = clip(toPlainText(firstTag(block, ['description', 'summary', 'content'])), 600);
    if (!title || !id) {
      continue;
    }
    topics.push({
      id,
      title,
      url,
      category,
      author,
      // A feed item without a date is dated "now" so it can still be shown; it
      // stays a baseline item the first time and is deduplicated by id after.
      createdAt: new Date(Number.isNaN(time) ? Date.now() : time).toISOString(),
      excerpt,
    });
  }
  return topics.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function fetchFeed(feedUrl, { fetchImpl = fetch } = {}) {
  const url = parseForumUrl(feedUrl);
  const xml = await fetchText(
    url.toString(),
    fetchImpl,
    'application/rss+xml, application/atom+xml, application/xml, text/xml',
  );
  return parseFeed(xml, url.toString());
}

/**
 * Read the topics of the configured forum.
 * @param {{ source_type: string, forum_url: string }} config
 */
export function fetchTopics(config, options = {}) {
  return config.source_type === 'feed'
    ? fetchFeed(config.forum_url, options)
    : fetchDiscourse(config.forum_url, options);
}
