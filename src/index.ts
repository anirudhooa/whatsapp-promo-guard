import pino from 'pino';
import { SessionManager } from './bot/sessionManager.js';
import { loadConfig } from './config.js';
import { PromoStore } from './db/store.js';
import { GeminiPromoClassifier } from './detector/gemini.js';
import { PromoDetector } from './detector/index.js';
import { createWebServer } from './web/server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({ level: config.logLevel });
  const store = await PromoStore.open({
    dbPath: config.dbPath,
    tursoDatabaseUrl: config.tursoDatabaseUrl,
    tursoAuthToken: config.tursoAuthToken,
  });

  if (config.tursoDatabaseUrl) {
    logger.info('Connected to Turso cloud database');
  } else {
    logger.info({ dbPath: config.dbPath }, 'Connected to local SQLite database');
  }

  const classifier = config.geminiApiKey
    ? new GeminiPromoClassifier(config.geminiApiKey, config.geminiDecisionModel)
    : null;

  if (!classifier) {
    logger.warn('GEMINI_API_KEY is not set — running in rule-based mode only');
  } else {
    logger.info({ model: config.geminiDecisionModel }, 'Hybrid rules + Gemini AI detector enabled');
  }

  const detector = new PromoDetector(classifier, logger);
  const sessionManager = new SessionManager(config, store, detector, logger);
  await sessionManager.restoreExistingSessions();

  const server = createWebServer(config, store, sessionManager, logger);
  server.listen(config.port, () => {
    logger.info({ port: config.port }, `Web dashboard listening on http://localhost:${config.port}`);
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down WhatsApp Promo Guard');
    server.close();
    await sessionManager.stopAll();
    store.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
