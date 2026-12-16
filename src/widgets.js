// -----------------------------------------------------------------------------
// Dashboard widget (Gladys 5.1+): the latest forum topics as a `card-list`.
// The content is DECLARATIVE: Gladys renders it with its own theme.
// The widget only reads the cache kept by the watcher: no network call here.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { clip } from './text.js';
import { WIDGET_KEY } from './watcher.js';

const NEW_BADGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_ITEMS = 5;
const LIST_MAX_ITEMS = 8; // card-list "list" display limit

function toCard(topic, now) {
  const card = {
    title: clip(topic.title, 60),
    date: topic.createdAt,
    links: topic.url.startsWith('https://')
      ? [{ url: topic.url, label: { en: 'Open', fr: 'Ouvrir' } }]
      : [],
  };
  const subtitle = [topic.category, topic.author].filter(Boolean).join(' · ');
  if (subtitle) {
    card.subtitle = clip(subtitle, 60);
  }
  if (topic.excerpt) {
    card.description = clip(topic.excerpt, 2000);
  }
  if (now - Date.parse(topic.createdAt) < NEW_BADGE_MS) {
    card.badge = { text: { en: 'New', fr: 'Nouveau' }, color: WIDGET_COLORS.INFO };
  }
  return card;
}

export function buildContent({ state, settings = {}, lastError = null, now = Date.now() }) {
  const requested = Number(settings.max_items);
  const max = Number.isFinite(requested)
    ? Math.min(LIST_MAX_ITEMS, Math.max(1, Math.round(requested)))
    : DEFAULT_MAX_ITEMS;

  if (state.latest.length === 0) {
    return {
      ttl_seconds: 60,
      components: [
        {
          type: 'text',
          variant: 'body',
          text: lastError
            ? {
                en: 'The forum cannot be reached. Check the integration configuration.',
                fr: "Le forum est injoignable. Vérifiez la configuration de l'intégration.",
              }
            : { en: 'No topic yet.', fr: 'Aucun sujet pour le moment.' },
        },
      ],
    };
  }
  return {
    ttl_seconds: 120,
    components: [
      {
        type: 'card-list',
        display: 'list',
        items: state.latest.slice(0, max).map((t) => toCard(t, now)),
      },
    ],
  };
}

/** Widgets keyed by the manifest widget key. */
export function createWidgets({ store, watcher }) {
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
  };
}
