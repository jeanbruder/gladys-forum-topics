// -----------------------------------------------------------------------------
// Forum watcher: polls the forum, remembers what it has seen, fires the scene
// triggers and keeps the widget caches fresh.
//
//   new_topic      a topic was created (public lists, no account needed)
//   topic_updated  a topic FOLLOWED by the user's Discourse account got replies
//
// Rules that avoid the classic traps:
//   - the FIRST successful read only records what exists (baseline): installing
//     the integration, or following a new topic, must not flood the phone;
//   - a topic is only announced as new if it was created recently;
//   - at most MAX_EVENTS_PER_CHECK events per read and per trigger, the oldest
//     are skipped silently (a long outage must not become a burst);
//   - an event that fails to publish is NOT marked as handled, it is retried;
//   - the user's own replies never notify;
//   - changing the forum, the type or the API key starts a new silent baseline.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { createLogger } from '@gladysassistant/integration-sdk';
import { ForumError, fetchFollowed, fetchPostExcerpt, fetchTopics } from './forum.js';
import { MAX_LATEST, MAX_SEEN } from './state.js';
import { clip } from './text.js';

const logger = createLogger({ name: 'watcher' });

export const NEW_TOPIC_TRIGGER = 'new_topic';
export const UPDATED_TOPIC_TRIGGER = 'topic_updated';
export const WIDGET_KEY = 'latest_topics';
export const FOLLOWED_WIDGET_KEY = 'followed_topics';
export const WIDGET_KEYS = [WIDGET_KEY, FOLLOWED_WIDGET_KEY];
export const MAX_EVENTS_PER_CHECK = 10;
export const MAX_TOPIC_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function sourceKey(config) {
  return `${config.source_type}|${config.forum_url}`;
}

/** Identity of the followed-topics baseline: forum + account + key (hashed, never stored raw). */
export function followKey(config) {
  const keyHash = createHash('sha256').update(config.api_key).digest('hex').slice(0, 8);
  return `follow|${sourceKey(config)}|${config.api_username || 'user-key'}|${keyHash}`;
}

/** Flat payload of the `new_topic` scene event (strings only, bounded). */
export function toEventData(topic) {
  return {
    id: topic.id,
    title: clip(topic.title, 300),
    url: topic.url,
    category: topic.category,
    author: topic.author,
    created_at: topic.createdAt,
    excerpt: clip(topic.excerpt, 300),
  };
}

/** Flat payload of the `topic_updated` scene event. */
export function toUpdateEventData(topic, { delta, author, excerpt }) {
  return {
    id: topic.id,
    title: clip(topic.title, 300),
    // Opens the topic at its last reply.
    url: `${topic.url}/${topic.postsCount}`,
    category: topic.category,
    author: author || topic.lastPoster,
    created_at: topic.lastPostedAt,
    new_posts: String(delta),
    excerpt: clip(excerpt, 300),
  };
}

export class ForumWatcher {
  /**
   * @param {{ gladys: object, store: import('./state.js').StateStore, getConfig: () => object,
   *           fetchTopics?: Function, fetchFollowed?: Function, fetchExcerpt?: Function,
   *           now?: () => number }} deps
   */
  constructor({
    gladys,
    store,
    getConfig,
    fetchTopics: fetcher = fetchTopics,
    fetchFollowed: followFetcher = fetchFollowed,
    fetchExcerpt: excerptFetcher = fetchPostExcerpt,
    now = Date.now,
  }) {
    this.gladys = gladys;
    this.store = store;
    this.getConfig = getConfig;
    this.fetcher = fetcher;
    this.followFetcher = followFetcher;
    this.excerptFetcher = excerptFetcher;
    this.now = now;
    this.timer = null;
    this.running = false;
    this.lastError = null;
    this.followedError = null;
  }

  /** (Re)start the periodic check; the first one runs immediately. */
  start() {
    this.stop();
    const minutes = this.getConfig().poll_interval_minutes;
    this.timer = setInterval(() => this.check(), minutes * 60_000);
    this.timer.unref?.();
    return this.check();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * One check (new topics, then followed topics). Never throws, never overlaps.
   * @returns {Promise<{ ok: boolean, baseline?: boolean, announced?: number, error?: string,
   *                      followed?: object }>}
   */
  async check() {
    if (this.running) {
      return { ok: true, announced: 0 };
    }
    this.running = true;
    try {
      const result = await this.#checkTopics();
      const followed = await this.#checkFollowed();
      if (followed.enabled) {
        result.followed = followed;
      }
      await this.#publishStatus();
      return result;
    } catch (err) {
      logger.error('Unexpected error during the forum check', err);
      return { ok: false, error: String(err?.message ?? err) };
    } finally {
      this.running = false;
    }
  }

  async #publishStatus() {
    const reason = this.lastError
      ? {
          en: `Forum unreachable: ${clip(this.lastError, 120)}`,
          fr: `Forum injoignable : ${clip(this.lastError, 120)}`,
        }
      : this.followedError
        ? {
            en: `Followed topics: ${clip(this.followedError, 120)}`,
            fr: `Sujets suivis : ${clip(this.followedError, 120)}`,
          }
        : null;
    await (
      reason
        ? this.gladys.setConnectionStatus(false, reason)
        : this.gladys.setConnectionStatus(true)
    ).catch(() => {});
  }

  async #checkTopics() {
    const config = this.getConfig();
    const { state } = this.store;

    let topics;
    try {
      topics = await this.fetcher(config, { now: this.now() });
    } catch (err) {
      const message = err instanceof ForumError ? err.message : String(err?.message ?? err);
      this.lastError = message;
      logger.warn(`Forum check failed: ${message}`);
      return { ok: false, error: message };
    }
    this.lastError = null;

    // A different forum: forget everything, the next read is a new baseline.
    const key = sourceKey(config);
    if (state.source !== key) {
      Object.assign(state, {
        source: key,
        baselined: false,
        seen: [],
        latest: [],
        checkedAt: null,
      });
    }

    const seen = new Set(state.seen);
    const wasBaselined = state.baselined;
    const announced = [];

    if (wasBaselined) {
      const horizon = this.now() - MAX_TOPIC_AGE_MS;
      const fresh = topics
        .filter((topic) => !seen.has(topic.id))
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      const recent = fresh.filter((topic) => Date.parse(topic.createdAt) >= horizon);
      const toAnnounce = recent.slice(-MAX_EVENTS_PER_CHECK);
      if (recent.length > toAnnounce.length) {
        logger.warn(
          `${recent.length} new topics: only the ${toAnnounce.length} newest are announced`,
        );
      }
      // Everything that is not announced now is marked seen (old or skipped).
      const retry = new Set();
      for (const topic of fresh) {
        if (!toAnnounce.includes(topic)) {
          seen.add(topic.id);
        }
      }
      for (const topic of toAnnounce) {
        const excerpt = topic.excerpt || (await this.#firstPostExcerpt(config, topic));
        try {
          await this.gladys.publishSceneEvent(
            NEW_TOPIC_TRIGGER,
            toEventData({ ...topic, excerpt }),
          );
          seen.add(topic.id);
          announced.push(topic);
        } catch (err) {
          retry.add(topic.id);
          logger.error(`Could not publish the scene event for topic ${topic.id}`, err);
        }
      }
      logger.info(
        `Forum checked: ${announced.length} new topic(s) announced, ${retry.size} to retry`,
      );
    } else {
      for (const topic of topics) {
        seen.add(topic.id);
      }
      logger.info(`Baseline recorded: ${topics.length} existing topic(s), no notification`);
    }

    state.baselined = true;
    state.seen = [...seen].slice(-MAX_SEEN);
    const previousLatest = JSON.stringify(state.latest);
    state.latest = topics.slice(0, MAX_LATEST);
    state.checkedAt = new Date(this.now()).toISOString();
    await this.store.save().catch((err) => logger.error('Could not save the state', err));

    if (announced.length > 0 || previousLatest !== JSON.stringify(state.latest)) {
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
    return { ok: true, baseline: !wasBaselined, announced: announced.length };
  }

  /**
   * Discourse topic lists carry no excerpt (pinned topics aside): read the first post.
   * Anonymous on purpose: the topic is public and the configured language then applies.
   */
  async #firstPostExcerpt(config, topic) {
    if (config.source_type !== 'discourse') return '';
    const post = await this.excerptFetcher(
      { ...config, api_key: '', api_username: '' },
      { ...topic, postsCount: 1 },
    ).catch(() => null);
    return post?.excerpt ?? '';
  }

  /**
   * Followed topics: a topic whose highest post number grew since the last
   * check got replies. A topic seen for the first time is only recorded.
   */
  async #checkFollowed() {
    const config = this.getConfig();
    if (!config.follow_enabled || config.source_type !== 'discourse') {
      this.followedError = null;
      return { enabled: false };
    }
    const followed = this.store.state.followed;

    let topics;
    try {
      topics = await this.followFetcher(config, { now: this.now() });
    } catch (err) {
      const message = err instanceof ForumError ? err.message : String(err?.message ?? err);
      this.followedError = message;
      logger.warn(`Followed topics check failed: ${message}`);
      return { enabled: true, ok: false, error: message };
    }
    this.followedError = null;

    const key = followKey(config);
    if (followed.source !== key) {
      Object.assign(followed, {
        source: key,
        baselined: false,
        counts: {},
        latest: [],
        checkedAt: null,
      });
    }

    const wasBaselined = followed.baselined;
    const me = (config.my_username || config.api_username).toLowerCase();
    const horizon = this.now() - MAX_TOPIC_AGE_MS;
    const nextCounts = {};
    const announced = [];
    const candidates = [];

    for (const topic of topics) {
      const known = followed.counts[topic.id];
      nextCounts[topic.id] = topic.postsCount;
      if (!wasBaselined || known === undefined || topic.postsCount <= known) {
        continue; // baseline, newly followed topic, or nothing new
      }
      if (Date.parse(topic.lastPostedAt) < horizon) {
        continue;
      }
      if (me && topic.lastPoster.toLowerCase() === me) {
        continue; // own reply
      }
      candidates.push({ topic, delta: topic.postsCount - known, known });
    }
    candidates.sort((a, b) => Date.parse(a.topic.lastPostedAt) - Date.parse(b.topic.lastPostedAt));
    const toAnnounce = candidates.slice(-MAX_EVENTS_PER_CHECK);
    if (candidates.length > toAnnounce.length) {
      logger.warn(
        `${candidates.length} updated topics: only the ${toAnnounce.length} newest are announced`,
      );
    }

    for (const { topic, delta, known } of toAnnounce) {
      const reply = await this.excerptFetcher(config, topic).catch(() => null);
      try {
        await this.gladys.publishSceneEvent(
          UPDATED_TOPIC_TRIGGER,
          toUpdateEventData(topic, { delta, author: reply?.author, excerpt: reply?.excerpt ?? '' }),
        );
        announced.push(topic);
      } catch (err) {
        nextCounts[topic.id] = known; // retried at the next check
        logger.error(`Could not publish the update event for topic ${topic.id}`, err);
      }
    }

    followed.baselined = true;
    followed.counts = nextCounts;
    const previousLatest = JSON.stringify(followed.latest);
    followed.latest = topics.slice(0, MAX_LATEST);
    followed.checkedAt = new Date(this.now()).toISOString();
    await this.store.save().catch((err) => logger.error('Could not save the state', err));
    logger.info(
      wasBaselined
        ? `Followed topics checked: ${announced.length} update(s) announced`
        : `Followed topics baseline recorded: ${topics.length} topic(s), no notification`,
    );

    if (announced.length > 0 || previousLatest !== JSON.stringify(followed.latest)) {
      this.gladys.requestWidgetRefresh(FOLLOWED_WIDGET_KEY);
    }
    return { enabled: true, ok: true, baseline: !wasBaselined, announced: announced.length };
  }
}
