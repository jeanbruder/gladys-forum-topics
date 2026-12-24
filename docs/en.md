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

On a multilingual Discourse forum, the **topic language** setting (French by default) applies to titles and excerpts.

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

## Followed topics (optional, Discourse only)

Get notified when the topics your forum account follows (watching or tracking)
receive new replies, with an excerpt of the last reply.

1. **Link your forum account** (no command line), in the **Configuration** tab,
   "Followed topics" section:
   - Click **Connect**: the forum opens in a new tab. Log in if needed, then click
     **Authorize**.
   - The forum displays a block of text (the authorization code): copy all of it.
   - Back in Gladys, click **Finish linking**, paste the code and confirm. The message
     shows your username. The request is valid for one hour.
   - **Unlink my account** deletes the key from the integration (you can also revoke it
     in your forum preferences, Apps tab).
   - Advanced: paste a key by hand in **User API key**
     (`node scripts/discourse-user-api-key.mjs request https://your-forum`).
2. Turn on **Watch followed topics** and save. Your username is found automatically
   so that your own replies never notify (you can force it in **My forum username**).
3. Add the **Followed topics** widget to a dashboard, and use the scene trigger
   **Followed topic updated** (filters: category, last replier). Variables:
   `title`, `url` (opens the topic at the last reply), `category`, `author`,
   `created_at`, `new_posts`, `excerpt`.

If the key is refused, the Configuration screen shows it and the integration
keeps announcing new topics. If the forum refuses the user key
request, ask its administrator to allow it, or to give you an admin API key (then
fill **Admin API username**).

## Good to know

- **New topic or reply?** In the widgets, a new topic has a blue "New" badge and a reply a green "Reply" badge (with its author as subtitle). The two tiles above the list count the last 24 hours, with the same colors and the Gladys icons. With a linked forum account, the "Forum topics" widget also lists the replies in your followed topics.
- **Installing is silent.** The first read only records the topics that already
  exist: you are notified of topics posted after that, never of the existing ones.
- Changing the forum URL or the forum type starts a new silent baseline.
- Only topics created during the last 7 days can be announced, so an old topic
  that gets unpinned or moved does not trigger a notification.
- At most 10 notifications are sent per check; after a long outage, only the
  newest ones are announced.
- If the forum is unreachable, the Configuration screen shows the reason and the
  integration keeps trying at the next interval.
- Followed topics are the ones you watch or track; topics you created are
  usually watched too. A topic you start following is recorded silently: only
  its next replies notify.
- Your API key is stored by Gladys, only sent over `https`, and never to a
  redirect. A user API key that is not used for a long time is revoked by the
  forum (180 days by default); the integration uses it at every check.
- The excerpt is best effort: if it cannot be read, the notification is sent without it.
