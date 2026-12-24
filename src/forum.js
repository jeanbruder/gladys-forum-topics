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
export class ForumError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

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

async function fetchText(url, fetchImpl, accept, headers = {}) {
  const authenticated = Object.keys(headers).some((name) => name.endsWith('Api-Key'));
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept, ...headers },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      // Custom auth headers are NOT stripped on a cross-origin redirect: never follow one.
      redirect: authenticated ? 'manual' : 'follow',
    });
  } catch (err) {
    throw new ForumError(`Forum unreachable: ${err?.cause?.code ?? err?.message ?? err}`);
  }
  if (authenticated && response.status >= 300 && response.status < 400) {
    const target = response.headers?.get?.('location') ?? 'another address';
    throw new ForumError(
      `The forum redirects to ${target}: set the final forum URL in the configuration`,
      response.status,
    );
  }
  if (response.status === 429) {
    throw new ForumError('The forum is rate limiting requests (HTTP 429), will retry later', 429);
  }
  if (authenticated && (response.status === 401 || response.status === 403)) {
    throw new ForumError(
      `Access refused (HTTP ${response.status}): check the API key and its "read" scope`,
      response.status,
    );
  }
  if (!response.ok) {
    throw new ForumError(`The forum answered HTTP ${response.status}`, response.status);
  }
  const body = await response.text();
  if (body.length > MAX_BODY_BYTES) {
    throw new ForumError('The forum answer is too large');
  }
  return body;
}

async function fetchJson(url, fetchImpl, headers) {
  const body = await fetchText(url, fetchImpl, 'application/json', headers);
  try {
    return JSON.parse(body);
  } catch {
    throw new ForumError('Not a Discourse forum: the answer is not JSON');
  }
}

/** Headers of an authenticated request: a user API key, or an admin key + username. */
export function authHeaders(config) {
  if (!config.api_key) return {};
  return config.api_username
    ? { 'Api-Key': config.api_key, 'Api-Username': config.api_username }
    : { 'User-Api-Key': config.api_key };
}

/**
 * A multilingual Discourse translates titles and posts for anonymous visitors: without a
 * requested language it serves its default one. Ask for ours, by header and `tl` parameter.
 * (With an API key, the language of the forum account applies instead.)
 */
function localized(url, language) {
  if (!language) return { url, headers: {} };
  return {
    url: `${url}${url.includes('?') ? '&' : '?'}tl=${language}`,
    headers: { 'Accept-Language': language },
  };
}

const toIso = (value) => {
  const time = Date.parse(value);
  return Number.isNaN(time) ? '' : new Date(time).toISOString();
};

// ----------------------------- Discourse --------------------------------------

function discourseBase(url) {
  // Keep a sub-path install (https://example.com/forum) but drop query / hash.
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** Category id -> name, fetched at most once an hour; best effort. */
const categoryCache = new Map();

async function discourseCategories(base, fetchImpl, now, language) {
  const cacheKey = `${base}|${language ?? ''}`;
  const cached = categoryCache.get(cacheKey);
  if (cached && now - cached.at < CATEGORY_CACHE_MS) {
    return cached.names;
  }
  const names = new Map(cached?.names ?? []);
  try {
    const request = localized(`${base}/categories.json`, language);
    const data = JSON.parse(
      await fetchText(request.url, fetchImpl, 'application/json', request.headers),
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
  categoryCache.set(cacheKey, { at: now, names });
  return names;
}

/** Test helper. */
export function resetCategoryCache() {
  categoryCache.clear();
}

function mapTopics(data, categories, base) {
  const rawTopics = data?.topic_list?.topics;
  if (!Array.isArray(rawTopics)) {
    throw new ForumError('Not a Discourse forum: unexpected topic list payload');
  }
  const users = new Map((data.users ?? []).map((user) => [user.id, user.username]));
  return rawTopics
    .filter((topic) => topic.archetype !== 'private_message' && topic.visible !== false)
    .map((topic) => {
      const createdAt = toIso(topic.created_at);
      return {
        id: String(topic.id),
        title: toPlainText(topic.fancy_title ?? topic.title),
        url: `${base}/t/${encodeURIComponent(topic.slug ?? 'topic')}/${topic.id}`,
        category: categories.get(topic.category_id) ?? '',
        // The first poster is the original poster.
        author: users.get(topic.posters?.[0]?.user_id) ?? '',
        createdAt,
        excerpt: toPlainText(topic.excerpt ?? ''),
        // Activity, used for the followed topics.
        postsCount: Number(topic.highest_post_number ?? topic.posts_count ?? 0),
        lastPostedAt: toIso(topic.last_posted_at) || createdAt,
        lastPoster: topic.last_poster_username ?? '',
      };
    })
    .filter((topic) => topic.title && topic.createdAt);
}

/**
 * Read the latest topics of a Discourse forum, newest created first.
 * @param {string} forumUrl base URL of the forum
 */
export async function fetchDiscourse(
  forumUrl,
  { fetchImpl = fetch, now = Date.now(), language } = {},
) {
  const base = discourseBase(parseForumUrl(forumUrl));
  const request = localized(`${base}/latest.json?order=created`, language);
  const data = await fetchJson(request.url, fetchImpl, request.headers);
  const categories = await discourseCategories(base, fetchImpl, now, language);
  return mapTopics(data, categories, base).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/**
 * Topics the user follows (watching or tracking), most recently active first.
 * Needs an API key; it is only ever sent over https, and never to a redirect.
 */
export async function fetchFollowed(config, { fetchImpl = fetch, now = Date.now() } = {}) {
  const url = parseForumUrl(config.forum_url);
  const headers = authHeaders(config);
  if (Object.keys(headers).length === 0) {
    throw new ForumError('Followed topics need an API key: see the documentation');
  }
  if (url.protocol !== 'https:') {
    throw new ForumError('An API key is only sent over https: use an https forum URL');
  }
  const base = discourseBase(url);
  const categories = await discourseCategories(base, fetchImpl, now, config.language);

  let lists;
  try {
    lists = [
      await fetchJson(
        `${base}/filter.json?q=${encodeURIComponent('in:watching,tracking')}`,
        fetchImpl,
        headers,
      ),
    ];
  } catch (err) {
    // Older Discourse without the /filter route: the two state lists do the same.
    if (err.status !== 404 && err.status !== 422) throw err;
    lists = [];
    for (const state of ['watching', 'tracking']) {
      lists.push(await fetchJson(`${base}/latest.json?state=${state}`, fetchImpl, headers));
    }
  }
  const byId = new Map();
  for (const list of lists) {
    for (const topic of mapTopics(list, categories, base)) byId.set(topic.id, topic);
  }
  return [...byId.values()].sort((a, b) => Date.parse(b.lastPostedAt) - Date.parse(a.lastPostedAt));
}

/**
 * Author and excerpt of the post number `postsCount` of a topic (the last reply, or 1). Best effort: null on any failure.
 * @param {{ id: string, url: string, postsCount: number }} topic
 */
export async function fetchPostExcerpt(config, topic, { fetchImpl = fetch } = {}) {
  try {
    const base = discourseBase(parseForumUrl(config.forum_url));
    const request = localized(
      `${base}/t/${encodeURIComponent(topic.id)}/${topic.postsCount}.json`,
      config.language,
    );
    const data = await fetchJson(request.url, fetchImpl, {
      ...request.headers,
      ...authHeaders(config),
    });
    const post = (data?.post_stream?.posts ?? []).find((p) => p.post_number === topic.postsCount);
    if (!post) return null;
    return { author: post.username ?? '', excerpt: clip(toPlainText(post.cooked ?? ''), 300) };
  } catch {
    return null;
  }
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
    : fetchDiscourse(config.forum_url, { language: config.language, ...options });
}

/** Username of the account an API key belongs to (best effort: null on any failure). */
export async function fetchCurrentUsername(config, { fetchImpl = fetch } = {}) {
  try {
    const url = parseForumUrl(config.forum_url);
    if (url.protocol !== 'https:') return null;
    const data = await fetchJson(
      `${discourseBase(url)}/session/current.json`,
      fetchImpl,
      authHeaders(config),
    );
    const name = data?.current_user?.username;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}
