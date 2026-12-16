// -----------------------------------------------------------------------------
// Forum watcher: polls the forum, remembers what it has seen, fires the
// `new_topic` scene trigger once per new topic and keeps the widget cache fresh.
//
// Rules that avoid the classic traps:
//   - the FIRST successful read only records the existing topics (baseline):
//     installing the integration must not flood the user's phone;
//   - a topic is only announced if it was created recently: an old topic that
//     reappears in the list (unpinned, un-archived, moved) is not "new";
//   - at most MAX_EVENTS_PER_CHECK events per read, the oldest are skipped
//     silently (a long outage must not become a burst of notifications);
//   - an event that fails to publish is NOT marked as seen, it is retried at
//     the next check;
//   - changing the forum or its type resets the state (new baseline).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { ForumError, fetchTopics } from './forum.js';
import { MAX_LATEST, MAX_SEEN } from './state.js';
import { clip } from './text.js';

const logger = createLogger({ name: 'watcher' });

export const NEW_TOPIC_TRIGGER = 'new_topic';
export const WIDGET_KEY = 'latest_topics';
export const MAX_EVENTS_PER_CHECK = 10;
export const MAX_TOPIC_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function sourceKey(config) {
  return `${config.source_type}|${config.forum_url}`;
}

/** Flat payload of the scene event (strings only, bounded). */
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

export class ForumWatcher {
  /**
   * @param {{ gladys: object, store: import('./state.js').StateStore, getConfig: () => object,
   *           fetchTopics?: Function, now?: () => number }} deps
   */
  constructor({ gladys, store, getConfig, fetchTopics: fetcher = fetchTopics, now = Date.now }) {
    this.gladys = gladys;
    this.store = store;
    this.getConfig = getConfig;
    this.fetcher = fetcher;
    this.now = now;
    this.timer = null;
    this.running = false;
    this.lastError = null;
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
   * One check. Never throws, never overlaps with another one.
   * @returns {Promise<{ ok: boolean, baseline?: boolean, announced?: number, error?: string }>}
   */
  async check() {
    if (this.running) {
      return { ok: true, announced: 0 };
    }
    this.running = true;
    try {
      return await this.#check();
    } catch (err) {
      logger.error('Unexpected error during the forum check', err);
      return { ok: false, error: String(err?.message ?? err) };
    } finally {
      this.running = false;
    }
  }

  async #check() {
    const config = this.getConfig();
    const { state } = this.store;

    let topics;
    try {
      topics = await this.fetcher(config, { now: this.now() });
    } catch (err) {
      const message = err instanceof ForumError ? err.message : String(err?.message ?? err);
      this.lastError = message;
      logger.warn(`Forum check failed: ${message}`);
      await this.gladys
        .setConnectionStatus(false, {
          en: `Forum unreachable: ${clip(message, 120)}`,
          fr: `Forum injoignable : ${clip(message, 120)}`,
        })
        .catch(() => {});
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
        try {
          await this.gladys.publishSceneEvent(NEW_TOPIC_TRIGGER, toEventData(topic));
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

    await this.gladys.setConnectionStatus(true).catch(() => {});
    if (announced.length > 0 || previousLatest !== JSON.stringify(state.latest)) {
      this.gladys.requestWidgetRefresh(WIDGET_KEY);
    }
    return { ok: true, baseline: !wasBaselined, announced: announced.length };
  }
}
