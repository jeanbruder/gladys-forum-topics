// Defaults mirror the manifest `config_schema` defaults (test/manifest.test.js checks it).
export const DEFAULT_CONFIG = {
  source_type: 'discourse', // 'discourse' | 'feed'
  forum_url: 'https://community.gladysassistant.com',
  poll_interval_minutes: 5,
};

export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 1440;

/**
 * Merge the user config with the defaults and force the types: a form can
 * deliver numbers as strings, and a cleared field as an empty string.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const minutes = Number(raw.poll_interval_minutes);
  return {
    source_type: raw.source_type === 'feed' ? 'feed' : 'discourse',
    forum_url:
      typeof raw.forum_url === 'string' && raw.forum_url.trim() !== ''
        ? raw.forum_url.trim()
        : DEFAULT_CONFIG.forum_url,
    poll_interval_minutes: Number.isFinite(minutes)
      ? Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(minutes)))
      : DEFAULT_CONFIG.poll_interval_minutes,
  };
}
