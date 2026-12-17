// -----------------------------------------------------------------------------
// Entry point of the "Forum Topics" external integration.
// Handlers are registered BEFORE connect(). The SDK reads GLADYS_HOST_API_URL,
// GLADYS_INTEGRATION_TOKEN and GLADYS_INTEGRATION_SELECTOR by itself.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './src/config.js';
import { StateStore } from './src/state.js';
import { ForumWatcher } from './src/watcher.js';
import { createWidgets } from './src/widgets.js';

const gladys = new GladysIntegration();
const store = new StateStore();
let config = normalizeConfig();

const watcher = new ForumWatcher({ gladys, store, getConfig: () => config });
const widgets = createWidgets({ store, watcher, getConfig: () => config });

// --- Widget content ----------------------------------------------------------
for (const [key, widget] of Object.entries(widgets)) {
  gladys.onWidgetGet(key, (request) => widget.get(request));
}

// --- "Check the forum now" button of the Configuration screen ----------------
gladys.onAction('check_now', async () => {
  const result = await watcher.check();
  if (!result.ok) {
    throw new Error(result.error);
  }
  const count = store.state.latest.length;
  const followed = result.followed;
  const followedEn = !followed
    ? ''
    : !followed.ok
      ? ` Followed topics: ${followed.error}.`
      : followed.baseline
        ? ` ${store.state.followed.latest.length} followed topic(s) recorded.`
        : ` ${followed.announced} followed topic update(s) announced.`;
  const followedFr = !followed
    ? ''
    : !followed.ok
      ? ` Sujets suivis : ${followed.error}.`
      : followed.baseline
        ? ` ${store.state.followed.latest.length} sujet(s) suivi(s) enregistré(s).`
        : ` ${followed.announced} mise(s) à jour de sujets suivis annoncée(s).`;
  return {
    en:
      (result.baseline
        ? `Forum reachable, ${count} existing topic(s) recorded (no notification).`
        : `Forum reachable, ${result.announced} new topic(s) announced.`) + followedEn,
    fr:
      (result.baseline
        ? `Forum joignable, ${count} sujet(s) existant(s) enregistré(s) (aucune notification).`
        : `Forum joignable, ${result.announced} nouveau(x) sujet(s) annoncé(s).`) + followedFr,
  };
});

// --- Configuration changed by the user ---------------------------------------
gladys.onConfigUpdated(async (newConfig) => {
  logger.info('onConfigUpdated -> restarting the watcher');
  config = normalizeConfig(newConfig);
  await watcher.start();
});

// --- Connection lifecycle ----------------------------------------------------
gladys.on('connected', async () => {
  try {
    config = normalizeConfig(await gladys.getConfig());
    await store.load();
    await watcher.start();
  } catch (err) {
    logger.error('Post-connection initialization failed', err);
    await gladys
      .setConnectionStatus(false, {
        en: 'Initialization failed, check the integration logs.',
        fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
      })
      .catch(() => {});
  }
});

gladys.on('disconnected', () => watcher.stop());

gladys.handleShutdown((signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
  watcher.stop();
});

logger.info('Starting the Forum Topics integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
