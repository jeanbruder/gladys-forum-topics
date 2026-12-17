# Changelog

All notable changes to this integration are documented here.

## [Unreleased]

### Added

- Dashboard widget listing the latest forum topics (Discourse JSON API, or any RSS / Atom feed).
- Scene trigger "New forum topic", with category and author filters and the title, URL, category, author, date and excerpt as variables.
- "Check the forum now" button in the Configuration screen.
- Followed topics (Discourse): scene trigger "Followed topic updated" (new replies, with the excerpt of the last reply), "Followed topics" widget, user API key option, and `scripts/discourse-user-api-key.mjs` to get that key.

### Fixed

- A topic with an invalid date no longer makes the whole read fail.
