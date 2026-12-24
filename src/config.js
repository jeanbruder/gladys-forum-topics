// Defaults mirror the manifest `config_schema` defaults (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  source_type: 'discourse', // 'discourse' | 'feed'
  forum_url: 'https://community.gladysassistant.com',
  poll_interval_minutes: 5,
  language: 'fr', // language asked to a multilingual Discourse forum: 'fr' | 'en'
  // Followed topics (Discourse only, needs a user API key).
  follow_enabled: false,
  api_key: '',
  api_username: '', // only for an admin API key; empty = user API key
  my_username: '', // own replies never notify
};

export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 1440;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const username = (value) => text(value).replace(/^@/, '');

/**
 * Merge the user config with the defaults and force the types: a form can
 * deliver numbers as strings, and a cleared field as an empty string.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const minutes = Number(raw.poll_interval_minutes);
  return {
    source_type: raw.source_type === 'feed' ? 'feed' : 'discourse',
    forum_url: text(raw.forum_url) || DEFAULT_CONFIG.forum_url,
    poll_interval_minutes: Number.isFinite(minutes)
      ? Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(minutes)))
      : DEFAULT_CONFIG.poll_interval_minutes,
    language: raw.language === 'en' ? 'en' : 'fr',
    follow_enabled: raw.follow_enabled === true || raw.follow_enabled === 'true',
    api_key: text(raw.api_key),
    api_username: username(raw.api_username),
    my_username: username(raw.my_username),
  };
}
