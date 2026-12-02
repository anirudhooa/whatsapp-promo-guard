import 'dotenv/config';

export interface AppConfig {
  geminiApiKey?: string;
  geminiDecisionModel: string;
  dbPath: string;
  tursoDatabaseUrl?: string;
  tursoAuthToken?: string;
  sessionsDir: string;
  commandPrefix: string;
  logLevel: string;
  port: number;
  adminMasterKey?: string;
}

export function loadConfig(): AppConfig {
  return {
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
    geminiDecisionModel: process.env.GEMINI_DECISION_MODEL?.trim() || 'gemini-decision-1',
    dbPath: process.env.DB_PATH?.trim() || './data/promo-guard.db',
    tursoDatabaseUrl: process.env.TURSO_DATABASE_URL?.trim() || undefined,
    tursoAuthToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
    sessionsDir: process.env.SESSIONS_DIR?.trim() || './data/sessions',
    commandPrefix: process.env.COMMAND_PREFIX?.trim() || '!',
    logLevel: process.env.LOG_LEVEL?.trim() || 'info',
    port: Number(process.env.PORT) || 3000,
    adminMasterKey: process.env.ADMIN_MASTER_KEY?.trim() || undefined,
  };
}
