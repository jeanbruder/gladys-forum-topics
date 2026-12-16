# Forum Topics

Watch a forum from Gladys: a dashboard widget lists the latest topics, and a
scene trigger fires for every new topic, so a scene can notify you on your
phone, announce it out loud, or anything else a scene can do.

Requires Gladys 5.1 or later.

## Configuration

1. Open the **Configuration** tab of the integration.
2. Pick the **forum type**:
   - **Discourse**: enter the base URL of the forum, for example
     `https://community.gladysassistant.com`. The integration reads the public
     topic list, no account or API key is needed.
   - **RSS / Atom feed**: enter the full URL of the feed that lists new topics
     (phpBB, Flarum, WordPress and most other forums provide one).
3. Set the **check interval** (5 minutes by default). Be kind to the forum:
   a few minutes is plenty.
4. Save, then press **Check the forum now** to test the connection.

The forum must be public: private forums that require a login are not supported.

## Dashboard widget

Add the **Forum Topics** widget to a dashboard. It shows the most recent topics
(title, category, author, date, a "New" badge for the last 24 hours) and a link
to open each one. The **Topics shown** setting of the widget goes from 1 to 8.
Links are only shown for `https` forums.

## Scene: be notified of each new topic

1. Create a scene and add the trigger **New forum topic** (category
   _Integrations_). Optionally restrict it to one category or one author (exact
   names; empty means any).
2. Add an action, for example **Send a message** with the text:

   `New forum topic: {{triggerEvent.data.title}} ({{triggerEvent.data.url}})`

Available variables: `title`, `url`, `category`, `author`, `created_at`,
`excerpt` (read as `{{triggerEvent.data.<name>}}`).

## Good to know

- **Installing is silent.** The first read only records the topics that already
  exist: you are notified of topics posted after that, never of the existing ones.
- Changing the forum URL or the forum type starts a new silent baseline.
- Only topics created during the last 7 days can be announced, so an old topic
  that gets unpinned or moved does not trigger a notification.
- At most 10 notifications are sent per check; after a long outage, only the
  newest ones are announced.
- If the forum is unreachable, the Configuration screen shows the reason and the
  integration keeps trying at the next interval.
