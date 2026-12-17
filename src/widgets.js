// -----------------------------------------------------------------------------
// Dashboard widgets (Gladys 5.1+), as declarative `card-list` contents.
// They only read the caches kept by the watcher: no network call here.
//   latest_topics    the latest created topics
//   followed_topics  the topics followed by the user's account, by activity
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { clip } from './text.js';
import { FOLLOWED_WIDGET_KEY, WIDGET_KEY } from './watcher.js';

const FRESH_BADGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ITEMS = 5;
const LIST_MAX_ITEMS = 8; // card-list "list" display limit

const openLink = (url) =>
  url.startsWith('https://') ? [{ url, label: { en: 'Open', fr: 'Ouvrir' } }] : [];

function toCard(topic, now) {
  const card = {
    title: clip(topic.title, 60),
    date: topic.createdAt,
    links: openLink(topic.url),
  };
  const subtitle = [topic.category, topic.author].filter(Boolean).join(' · ');
  if (subtitle) {
    card.subtitle = clip(subtitle, 60);
  }
  if (topic.excerpt) {
    card.description = clip(topic.excerpt, 2000);
  }
  if (now - Date.parse(topic.createdAt) < FRESH_BADGE_MS) {
    card.badge = { text: { en: 'New', fr: 'Nouveau' }, color: WIDGET_COLORS.INFO };
  }
  return card;
}

function toFollowedCard(topic, now) {
  const card = {
    title: clip(topic.title, 60),
    date: topic.lastPostedAt,
    // Opens the topic at its last reply.
    links: openLink(`${topic.url}/${topic.postsCount}`),
  };
  const subtitle = [topic.category, topic.lastPoster].filter(Boolean).join(' · ');
  if (subtitle) {
    card.subtitle = clip(subtitle, 60);
  }
  if (now - Date.parse(topic.lastPostedAt) < FRESH_BADGE_MS) {
    card.badge = { text: { en: 'Active', fr: 'Actif' }, color: WIDGET_COLORS.SUCCESS };
  }
  return card;
}

const text = (message) => ({
  ttl_seconds: 60,
  components: [{ type: 'text', variant: 'body', text: message }],
});

function maxItems(settings) {
  const requested = Number(settings.max_items);
  return Number.isFinite(requested)
    ? Math.min(LIST_MAX_ITEMS, Math.max(1, Math.round(requested)))
    : DEFAULT_MAX_ITEMS;
}

export function buildContent({ state, settings = {}, lastError = null, now = Date.now() }) {
  if (state.latest.length === 0) {
    return text(
      lastError
        ? {
            en: 'The forum cannot be reached. Check the integration configuration.',
            fr: "Le forum est injoignable. Vérifiez la configuration de l'intégration.",
          }
        : { en: 'No topic yet.', fr: 'Aucun sujet pour le moment.' },
    );
  }
  return {
    ttl_seconds: 120,
    components: [
      {
        type: 'card-list',
        display: 'list',
        items: state.latest.slice(0, maxItems(settings)).map((t) => toCard(t, now)),
      },
    ],
  };
}

export function buildFollowedContent({
  config,
  state,
  settings = {},
  error = null,
  now = Date.now(),
}) {
  const followed = state.followed;
  if (!config.follow_enabled || config.source_type !== 'discourse') {
    return text({
      en: 'Followed topics are off. Turn them on in the integration configuration.',
      fr: "Les sujets suivis sont désactivés. Activez-les dans la configuration de l'intégration.",
    });
  }
  if (followed.latest.length === 0) {
    return text(
      error
        ? {
            en: 'Followed topics cannot be read. Check the API key in the configuration.',
            fr: 'Les sujets suivis sont illisibles. Vérifiez la clé API dans la configuration.',
          }
        : { en: 'No followed topic.', fr: 'Aucun sujet suivi.' },
    );
  }
  return {
    ttl_seconds: 120,
    components: [
      {
        type: 'card-list',
        display: 'list',
        items: followed.latest.slice(0, maxItems(settings)).map((t) => toFollowedCard(t, now)),
      },
    ],
  };
}

/** Widgets keyed by the manifest widget key. */
export function createWidgets({ store, watcher, getConfig = () => ({}) }) {
  return {
    [WIDGET_KEY]: {
      async get({ settings }) {
        // Cold start (nothing cached yet): do one check instead of an empty card.
        if (store.state.latest.length === 0 && !store.state.checkedAt) {
          await watcher.check();
        }
        return buildContent({ state: store.state, settings, lastError: watcher.lastError });
      },
    },
    [FOLLOWED_WIDGET_KEY]: {
      async get({ settings }) {
        const config = getConfig();
        if (config.follow_enabled && !store.state.followed.checkedAt && !watcher.followedError) {
          await watcher.check();
        }
        return buildFollowedContent({
          config,
          state: store.state,
          settings,
          error: watcher.followedError,
        });
      },
    },
  };
}
