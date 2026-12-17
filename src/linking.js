// -----------------------------------------------------------------------------
// Link the user's forum account without any command line:
//   1. "Connect" button (account_link field) -> authorizeUrl(): the page where
//      the user authorizes the integration on the forum
//   2. the forum displays a code: the user pastes it in the "Finish" action
//      -> link(): decrypts it, stores the key, finds the username
//   3. "Unlink" action -> unlink()
// -----------------------------------------------------------------------------

import { fetchCurrentUsername } from './forum.js';

const msg = (en, fr) => ({ en, fr });

export function createLinking({ keys, watcher, getConfig, fetchImpl = fetch }) {
  return {
    async authorizeUrl() {
      const config = getConfig();
      if (config.source_type !== 'discourse') {
        throw new Error('Linking an account only works with a Discourse forum');
      }
      try {
        return await keys.begin(config.forum_url);
      } catch (err) {
        throw new Error(`Cannot start the authorization: ${err.message}`, { cause: err });
      }
    },

    async link({ payload } = {}) {
      const config = getConfig();
      let stored;
      try {
        stored = await keys.complete(String(payload ?? ''));
      } catch (err) {
        if (err.message === 'NO_PENDING_REQUEST') {
          throw new Error(
            'Click "Connect" first (the request is valid one hour), then paste the code the forum shows. ' +
              "/ Cliquez d'abord sur « Connecter » (valable une heure), puis collez le code affiché par le forum.",
            { cause: err },
          );
        }
        throw err;
      }
      const username = await fetchCurrentUsername(
        { ...config, api_key: stored.key, api_username: '' },
        { fetchImpl },
      );
      if (username) await keys.setUsername(username);

      const who = username ? ` (${username})` : '';
      if (!config.follow_enabled) {
        return msg(
          `Account linked${who}. Now turn on "Watch followed topics" and save.`,
          `Compte relié${who}. Activez maintenant « Surveiller les sujets suivis » puis enregistrez.`,
        );
      }
      const result = await watcher.check();
      const followed = result.followed;
      if (followed && !followed.ok) {
        return msg(
          `Account linked${who}, but reading the followed topics failed: ${followed.error}.`,
          `Compte relié${who}, mais la lecture des sujets suivis a échoué : ${followed.error}.`,
        );
      }
      return msg(
        `Account linked${who}. Followed topics are now watched.`,
        `Compte relié${who}. Les sujets suivis sont maintenant surveillés.`,
      );
    },

    async unlink() {
      await keys.clear();
      await watcher.check().catch(() => {});
      return msg(
        'Account unlinked: the key was deleted from the integration. You can also revoke it in your forum preferences (Apps tab).',
        "Compte délié : la clé a été supprimée de l'intégration. Vous pouvez aussi la révoquer dans vos préférences du forum (onglet Applications).",
      );
    },
  };
}
