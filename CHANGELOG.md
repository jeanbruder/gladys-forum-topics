# Changelog

All notable changes to this integration are documented here.

## [Unreleased]

## [1.4.0] - 2026-12-24

### Added

- "Topic language" setting (French by default) for multilingual Discourse forums.

### Fixed

- Titles of a multilingual forum were received in English.
- The excerpt of the "New forum topic" trigger was empty: it is now read from the first post.

## [1.3.0] - 2026-12-18

### Changed

- The "Forum topics" widget is now a single chronological feed: new topics and, when the forum account is linked, the replies in the followed topics, each one marked (blue "New" / green "Reply" badge, always shown, whatever the age).
- The 24 h counters are now two left aligned tiles above the list, with the Gladys icons `plus-circle` and `corner-down-right`, instead of a right aligned row.

## [1.2.0] - 2026-12-18

### Added

- Integration cover image.
- Widgets tell a new topic from a reply: blue "New" badge, green "Reply" badge (with the replier in the subtitle), and a summary under the list with the Gladys icons `plus-circle` and `corner-down-right` in the same colors.

## [1.1.0] - 2026-12-17

### Added

- Dashboard widget listing the latest forum topics (Discourse JSON API, or any RSS / Atom feed).
- Scene trigger "New forum topic", with category and author filters and the title, URL, category, author, date and excerpt as variables.
- "Check the forum now" button in the Configuration screen.
- Followed topics (Discourse): scene trigger "Followed topic updated" (new replies, with the excerpt of the last reply), "Followed topics" widget, a "Connect" button and a "Finish linking" action to link the forum account from Gladys (no command line), a manual user API key option, and `scripts/discourse-user-api-key.mjs` as an alternative.

### Fixed

- A topic with an invalid date no longer makes the whole read fail.

[Unreleased]: https://github.com/jeanbruder/gladys-forum-topics/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/jeanbruder/gladys-forum-topics/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/jeanbruder/gladys-forum-topics/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/jeanbruder/gladys-forum-topics/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/jeanbruder/gladys-forum-topics/releases/tag/v1.1.0
