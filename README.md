# Gladys Forum Topics

External integration for [Gladys Assistant](https://gladysassistant.com) (5.1+):

- a **dashboard widget** listing the latest topics of a forum;
- a **scene trigger** fired for every new topic (`{{triggerEvent.data.title}}`, `url`, `category`, `author`, `created_at`, `excerpt`).
- a **followed topics** mode (Discourse): scene trigger `topic_updated` and a widget, with a user API key (`scripts/discourse-user-api-key.mjs`).

Works with Discourse forums (base URL) and any forum exposing an RSS / Atom feed.

User documentation: [`docs/en.md`](docs/en.md) · [`docs/fr.md`](docs/fr.md).

## Develop

```bash
npm install
npm test            # node --test, no network
npm run lint
npm run format:check
```

Layout: `src/forum.js` (Discourse + RSS/Atom readers), `src/watcher.js` (polling, new-topic
detection, scene events), `src/state.js` (state in `/data`), `src/widgets.js` (widget content),
`index.js` (SDK wiring).

## Publish

1. The manifest `docker_image` points to `ghcr.io/jeanbruder/gladys-forum-topics`.
2. Build and push a multi-architecture image to a **public** `ghcr.io` package
   (the workflow in `.github/workflows` does it on a `vX.Y.Z` tag).
3. Bump `version` (manifest, `package.json`) and the `docker_image` tag together before tagging.
