import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

export interface Tenant {
  tenantId: string;
  label: string;
  storePreviews: boolean;
  createdAt: string;
}

export interface GroupSettings {
  tenantId: string;
  groupJid: string;
  enabled: boolean;
  aiEnabled: boolean;
  deleteMessage: boolean;
  warnUser: boolean;
  maxStrikes: number;
  warnTemplate: string;
  updatedAt: string;
}

export type RuleType = 'allow_domain' | 'allow_keyword' | 'block_keyword';

export interface GroupRule {
  id: number;
  tenantId: string;
  groupJid: string;
  ruleType: RuleType;
  pattern: string;
  createdAt: string;
}

export interface ModerationLogInput {
  tenantId: string;
  groupJid: string;
  userJid: string;
  messageId?: string;
  messagePreview: string;
  reason: string;
  source: 'rules' | 'gemini';
  confidence: number;
  actionTaken: string;
}

export interface ModerationLogEntry {
  id: number;
  groupJid: string;
  userJid: string;
  messagePreview: string;
  reason: string;
  source: string;
  confidence: number;
  actionTaken: string;
  createdAt: string;
}

export interface GroupStats {
  totalBlocked: number;
  byRules: number;
  byAi: number;
  uniqueOffenders: number;
}

export interface StoreOptions {
  dbPath?: string;
  tursoDatabaseUrl?: string;
  tursoAuthToken?: string;
}

const DEFAULT_WARN_TEMPLATE =
  '⚠️ @{user}, promotional messages are not allowed in this group. (Strike {strikes}/{max})';

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export class PromoStore {
  private client: Client;

  private constructor(client: Client) {
    this.client = client;
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransientSocket =
          msg.includes('fetch failed') ||
          msg.includes('other side closed') ||
          msg.includes('ECONNRESET');
        if (!isTransientSocket || attempt === 2) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  private execute(stmt: string | { sql: string; args?: Array<string | number | null> }) {
    return this.withRetry(() => this.client.execute(stmt as never));
  }

  private executeMultiple(sql: string) {
    return this.withRetry(() => this.client.executeMultiple(sql));
  }

  private executeBatch(
    stmts: Array<{ sql: string; args?: Array<string | number | null> }>
  ) {
    return this.withRetry(() => this.client.batch(stmts as never, 'write'));
  }

  static async open(opts: StoreOptions): Promise<PromoStore> {
    let client: Client;
    if (opts.tursoDatabaseUrl) {
      client = createClient({
        url: opts.tursoDatabaseUrl,
        authToken: opts.tursoAuthToken,
      });
    } else {
      const dbPath = opts.dbPath ?? './data/promo-guard.db';
      if (dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      }
      client = createClient({
        url: dbPath === ':memory:' ? ':memory:' : `file:${dbPath}`,
      });
    }

    const store = new PromoStore(client);
    await store.migrate();
    return store;
  }

  private async hasColumn(table: string, column: string): Promise<boolean> {
    const res = await this.execute(`PRAGMA table_info(${table})`);
    return res.rows.some((r) => String(r.name) === column);
  }

  private async migrate(): Promise<void> {
    const existingTables = await this.execute(
      "SELECT name FROM sqlite_master WHERE type='table'"
    );
    const tableNames = new Set(existingTables.rows.map((r) => String(r.name)));

    if (tableNames.has('group_settings') && !(await this.hasColumn('group_settings', 'tenant_id'))) {
      await this.executeMultiple(`
        DROP TABLE IF EXISTS group_settings;
        DROP TABLE IF EXISTS group_rules;
        DROP TABLE IF EXISTS user_strikes;
        DROP TABLE IF EXISTS moderation_logs;
      `);
    }

    await this.executeMultiple(`
      CREATE TABLE IF NOT EXISTS tenants (
        tenant_id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        store_previews INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS baileys_auth (
        tenant_id TEXT NOT NULL,
        key_id TEXT NOT NULL,
        value_json TEXT NOT NULL,
        PRIMARY KEY (tenant_id, key_id)
      );

      CREATE TABLE IF NOT EXISTS group_settings (
        tenant_id TEXT NOT NULL,
        group_jid TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        ai_enabled INTEGER NOT NULL DEFAULT 1,
        delete_message INTEGER NOT NULL DEFAULT 1,
        warn_user INTEGER NOT NULL DEFAULT 1,
        max_strikes INTEGER NOT NULL DEFAULT 3,
        warn_template TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, group_jid)
      );

      CREATE TABLE IF NOT EXISTS group_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        group_jid TEXT NOT NULL,
        rule_type TEXT NOT NULL,
        pattern TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(tenant_id, group_jid, rule_type, pattern)
      );

      CREATE TABLE IF NOT EXISTS user_strikes (
        tenant_id TEXT NOT NULL,
        group_jid TEXT NOT NULL,
        user_jid TEXT NOT NULL,
        strikes INTEGER NOT NULL DEFAULT 0,
        last_violation_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, group_jid, user_jid)
      );

      CREATE TABLE IF NOT EXISTS moderation_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        group_jid TEXT NOT NULL,
        user_jid TEXT NOT NULL,
        message_id TEXT,
        message_preview TEXT NOT NULL,
        reason TEXT NOT NULL,
        source TEXT NOT NULL,
        confidence REAL NOT NULL,
        action_taken TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  async createTenant(label: string): Promise<{ tenant: Tenant; accessToken: string }> {
    const tenantId = `t_${crypto.randomBytes(8).toString('hex')}`;
    const accessToken = `pg_${crypto.randomBytes(24).toString('hex')}`;
    const now = new Date().toISOString();
    const cleanLabel = label.trim() || 'My Workspace';

    await this.execute({
      sql: `INSERT INTO tenants (tenant_id, label, token_hash, store_previews, created_at)
            VALUES (?, ?, ?, 0, ?)`,
      args: [tenantId, cleanLabel, hashToken(accessToken), now],
    });

    return {
      tenant: {
        tenantId,
        label: cleanLabel,
        storePreviews: false,
        createdAt: now,
      },
      accessToken,
    };
  }

  async getTenantByToken(accessToken: string): Promise<Tenant | null> {
    const res = await this.execute({
      sql: 'SELECT tenant_id, label, store_previews, created_at FROM tenants WHERE token_hash = ?',
      args: [hashToken(accessToken)],
    });
    const row = res.rows[0];
    if (!row) return null;
    return {
      tenantId: String(row.tenant_id),
      label: String(row.label),
      storePreviews: Boolean(row.store_previews),
      createdAt: String(row.created_at),
    };
  }

  async getTenant(tenantId: string): Promise<Tenant | null> {
    const res = await this.execute({
      sql: 'SELECT tenant_id, label, store_previews, created_at FROM tenants WHERE tenant_id = ?',
      args: [tenantId],
    });
    const row = res.rows[0];
    if (!row) return null;
    return {
      tenantId: String(row.tenant_id),
      label: String(row.label),
      storePreviews: Boolean(row.store_previews),
      createdAt: String(row.created_at),
    };
  }

  async listTenants(): Promise<Tenant[]> {
    const res = await this.execute(
      'SELECT tenant_id, label, store_previews, created_at FROM tenants ORDER BY created_at ASC'
    );
    return res.rows.map((row) => ({
      tenantId: String(row.tenant_id),
      label: String(row.label),
      storePreviews: Boolean(row.store_previews),
      createdAt: String(row.created_at),
    }));
  }

  async updateTenantPrivacy(tenantId: string, storePreviews: boolean): Promise<Tenant | null> {
    await this.execute({
      sql: 'UPDATE tenants SET store_previews = ? WHERE tenant_id = ?',
      args: [storePreviews ? 1 : 0, tenantId],
    });
    return this.getTenant(tenantId);
  }

  async getAllGroupSettings(tenantId: string): Promise<Map<string, GroupSettings>> {
    const res = await this.execute({
      sql: 'SELECT * FROM group_settings WHERE tenant_id = ?',
      args: [tenantId],
    });
    const map = new Map<string, GroupSettings>();
    for (const row of res.rows) {
      const groupJid = String(row.group_jid);
      map.set(groupJid, {
        tenantId: String(row.tenant_id),
        groupJid,
        enabled: Boolean(row.enabled),
        aiEnabled: Boolean(row.ai_enabled),
        deleteMessage: Boolean(row.delete_message),
        warnUser: Boolean(row.warn_user),
        maxStrikes: Number(row.max_strikes),
        warnTemplate: String(row.warn_template),
        updatedAt: String(row.updated_at),
      });
    }
    return map;
  }

  defaultGroupSettings(tenantId: string, groupJid: string): GroupSettings {
    return {
      tenantId,
      groupJid,
      enabled: false,
      aiEnabled: true,
      deleteMessage: true,
      warnUser: true,
      maxStrikes: 3,
      warnTemplate: DEFAULT_WARN_TEMPLATE,
      updatedAt: new Date().toISOString(),
    };
  }

  async getAllGroupStats(tenantId: string): Promise<Map<string, GroupStats>> {
    const res = await this.execute({
      sql: `SELECT
              group_jid,
              COUNT(*) as totalBlocked,
              SUM(CASE WHEN source = 'rules' THEN 1 ELSE 0 END) as byRules,
              SUM(CASE WHEN source = 'gemini' THEN 1 ELSE 0 END) as byAi,
              COUNT(DISTINCT user_jid) as uniqueOffenders
            FROM moderation_logs
            WHERE tenant_id = ?
            GROUP BY group_jid`,
      args: [tenantId],
    });
    const map = new Map<string, GroupStats>();
    for (const row of res.rows) {
      map.set(String(row.group_jid), {
        totalBlocked: Number(row.totalBlocked ?? 0),
        byRules: Number(row.byRules ?? 0),
        byAi: Number(row.byAi ?? 0),
        uniqueOffenders: Number(row.uniqueOffenders ?? 0),
      });
    }
    return map;
  }

  async getGroupSettings(tenantId: string, groupJid: string): Promise<GroupSettings> {
    const res = await this.execute({
      sql: 'SELECT * FROM group_settings WHERE tenant_id = ? AND group_jid = ?',
      args: [tenantId, groupJid],
    });
    const row = res.rows[0];

    if (!row) {
      const now = new Date().toISOString();
      await this.execute({
        sql: `INSERT INTO group_settings (
          tenant_id, group_jid, enabled, ai_enabled, delete_message, warn_user, max_strikes, warn_template, updated_at
        ) VALUES (?, ?, 0, 1, 1, 1, 3, ?, ?)`,
        args: [tenantId, groupJid, DEFAULT_WARN_TEMPLATE, now],
      });

      return {
        tenantId,
        groupJid,
        enabled: false,
        aiEnabled: true,
        deleteMessage: true,
        warnUser: true,
        maxStrikes: 3,
        warnTemplate: DEFAULT_WARN_TEMPLATE,
        updatedAt: now,
      };
    }

    return {
      tenantId: String(row.tenant_id),
      groupJid: String(row.group_jid),
      enabled: Boolean(row.enabled),
      aiEnabled: Boolean(row.ai_enabled),
      deleteMessage: Boolean(row.delete_message),
      warnUser: Boolean(row.warn_user),
      maxStrikes: Number(row.max_strikes),
      warnTemplate: String(row.warn_template),
      updatedAt: String(row.updated_at),
    };
  }

  async updateGroupSettings(
    tenantId: string,
    groupJid: string,
    patch: Partial<Omit<GroupSettings, 'tenantId' | 'groupJid' | 'updatedAt'>>
  ): Promise<GroupSettings> {
    const current = await this.getGroupSettings(tenantId, groupJid);
    const next: GroupSettings = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };

    await this.execute({
      sql: `UPDATE group_settings
            SET enabled = ?, ai_enabled = ?, delete_message = ?, warn_user = ?, max_strikes = ?, warn_template = ?, updated_at = ?
            WHERE tenant_id = ? AND group_jid = ?`,
      args: [
        next.enabled ? 1 : 0,
        next.aiEnabled ? 1 : 0,
        next.deleteMessage ? 1 : 0,
        next.warnUser ? 1 : 0,
        next.maxStrikes,
        next.warnTemplate,
        next.updatedAt,
        tenantId,
        groupJid,
      ],
    });

    return next;
  }

  async addRule(
    tenantId: string,
    groupJid: string,
    ruleType: RuleType,
    pattern: string
  ): Promise<boolean> {
    const normalized = pattern.trim().toLowerCase();
    if (!normalized) return false;
    const res = await this.execute({
      sql: `INSERT OR IGNORE INTO group_rules (tenant_id, group_jid, rule_type, pattern, created_at)
            VALUES (?, ?, ?, ?, ?)`,
      args: [tenantId, groupJid, ruleType, normalized, new Date().toISOString()],
    });
    return res.rowsAffected > 0;
  }

  async removeRule(
    tenantId: string,
    groupJid: string,
    ruleType: RuleType,
    pattern: string
  ): Promise<boolean> {
    const normalized = pattern.trim().toLowerCase();
    const res = await this.execute({
      sql: 'DELETE FROM group_rules WHERE tenant_id = ? AND group_jid = ? AND rule_type = ? AND pattern = ?',
      args: [tenantId, groupJid, ruleType, normalized],
    });
    return res.rowsAffected > 0;
  }

  async listRules(tenantId: string, groupJid: string): Promise<GroupRule[]> {
    const res = await this.execute({
      sql: `SELECT id, tenant_id, group_jid, rule_type, pattern, created_at
            FROM group_rules
            WHERE tenant_id = ? AND (group_jid = ? OR group_jid = '*')
            ORDER BY id ASC`,
      args: [tenantId, groupJid],
    });

    return res.rows.map((row) => ({
      id: Number(row.id),
      tenantId: String(row.tenant_id),
      groupJid: String(row.group_jid),
      ruleType: row.rule_type as RuleType,
      pattern: String(row.pattern),
      createdAt: String(row.created_at),
    }));
  }

  async incrementStrike(tenantId: string, groupJid: string, userJid: string): Promise<number> {
    const now = new Date().toISOString();
    await this.execute({
      sql: `INSERT INTO user_strikes (tenant_id, group_jid, user_jid, strikes, last_violation_at)
            VALUES (?, ?, ?, 1, ?)
            ON CONFLICT(tenant_id, group_jid, user_jid) DO UPDATE SET
              strikes = strikes + 1,
              last_violation_at = excluded.last_violation_at`,
      args: [tenantId, groupJid, userJid, now],
    });

    return this.getStrikes(tenantId, groupJid, userJid);
  }

  async resetStrikes(tenantId: string, groupJid: string, userJid: string): Promise<void> {
    await this.execute({
      sql: 'DELETE FROM user_strikes WHERE tenant_id = ? AND group_jid = ? AND user_jid = ?',
      args: [tenantId, groupJid, userJid],
    });
  }

  async getStrikes(tenantId: string, groupJid: string, userJid: string): Promise<number> {
    const res = await this.execute({
      sql: 'SELECT strikes FROM user_strikes WHERE tenant_id = ? AND group_jid = ? AND user_jid = ?',
      args: [tenantId, groupJid, userJid],
    });
    const row = res.rows[0];
    return row ? Number(row.strikes) : 0;
  }

  async logModeration(input: ModerationLogInput): Promise<void> {
    const tenant = await this.getTenant(input.tenantId);
    const preview = tenant?.storePreviews
      ? input.messagePreview.slice(0, 240)
      : '[preview hidden for privacy]';

    await this.execute({
      sql: `INSERT INTO moderation_logs (
        tenant_id, group_jid, user_jid, message_id, message_preview, reason, source, confidence, action_taken, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        input.tenantId,
        input.groupJid,
        input.userJid,
        input.messageId ?? null,
        preview,
        input.reason,
        input.source,
        input.confidence,
        input.actionTaken,
        new Date().toISOString(),
      ],
    });
  }

  async getGroupStats(tenantId: string, groupJid: string): Promise<GroupStats> {
    const res = await this.execute({
      sql: `SELECT
              COUNT(*) as totalBlocked,
              SUM(CASE WHEN source = 'rules' THEN 1 ELSE 0 END) as byRules,
              SUM(CASE WHEN source = 'gemini' THEN 1 ELSE 0 END) as byAi,
              COUNT(DISTINCT user_jid) as uniqueOffenders
            FROM moderation_logs
            WHERE tenant_id = ? AND group_jid = ?`,
      args: [tenantId, groupJid],
    });
    const row = res.rows[0];
    return {
      totalBlocked: Number(row?.totalBlocked ?? 0),
      byRules: Number(row?.byRules ?? 0),
      byAi: Number(row?.byAi ?? 0),
      uniqueOffenders: Number(row?.uniqueOffenders ?? 0),
    };
  }

  async getRecentLogs(
    tenantId: string,
    groupJid: string,
    limit = 20
  ): Promise<ModerationLogEntry[]> {
    const res = await this.execute({
      sql: `SELECT id, group_jid, user_jid, message_preview, reason, source, confidence, action_taken, created_at
            FROM moderation_logs
            WHERE tenant_id = ? AND group_jid = ?
            ORDER BY id DESC
            LIMIT ?`,
      args: [tenantId, groupJid, limit],
    });

    return res.rows.map((row) => ({
      id: Number(row.id),
      groupJid: String(row.group_jid),
      userJid: String(row.user_jid),
      messagePreview: String(row.message_preview),
      reason: String(row.reason),
      source: String(row.source),
      confidence: Number(row.confidence),
      actionTaken: String(row.action_taken),
      createdAt: String(row.created_at),
    }));
  }

  async getAllAuthValues(tenantId: string): Promise<Map<string, string>> {
    const res = await this.execute({
      sql: 'SELECT key_id, value_json FROM baileys_auth WHERE tenant_id = ?',
      args: [tenantId],
    });
    const map = new Map<string, string>();
    for (const row of res.rows) {
      map.set(String(row.key_id), String(row.value_json));
    }
    return map;
  }

  async batchAuthUpdates(
    tenantId: string,
    upserts: Array<{ keyId: string; valueJson: string }>,
    deletes: string[]
  ): Promise<void> {
    const stmts = [
      ...upserts.map((u) => ({
        sql: `INSERT INTO baileys_auth (tenant_id, key_id, value_json)
              VALUES (?, ?, ?)
              ON CONFLICT(tenant_id, key_id) DO UPDATE SET value_json = excluded.value_json`,
        args: [tenantId, u.keyId, u.valueJson],
      })),
      ...deletes.map((keyId) => ({
        sql: 'DELETE FROM baileys_auth WHERE tenant_id = ? AND key_id = ?',
        args: [tenantId, keyId],
      })),
    ];
    if (stmts.length > 0) {
      await this.executeBatch(stmts);
    }
  }

  async getAuthValue(tenantId: string, keyId: string): Promise<string | null> {
    const res = await this.execute({
      sql: 'SELECT value_json FROM baileys_auth WHERE tenant_id = ? AND key_id = ?',
      args: [tenantId, keyId],
    });
    const row = res.rows[0];
    return row ? String(row.value_json) : null;
  }

  async setAuthValue(tenantId: string, keyId: string, valueJson: string): Promise<void> {
    await this.execute({
      sql: `INSERT INTO baileys_auth (tenant_id, key_id, value_json)
            VALUES (?, ?, ?)
            ON CONFLICT(tenant_id, key_id) DO UPDATE SET value_json = excluded.value_json`,
      args: [tenantId, keyId, valueJson],
    });
  }

  async deleteAuthValue(tenantId: string, keyId: string): Promise<void> {
    await this.execute({
      sql: 'DELETE FROM baileys_auth WHERE tenant_id = ? AND key_id = ?',
      args: [tenantId, keyId],
    });
  }

  async listAuthTenants(): Promise<string[]> {
    const res = await this.execute(
      "SELECT DISTINCT tenant_id FROM baileys_auth WHERE key_id = 'creds'"
    );
    return res.rows.map((r) => String(r.tenant_id));
  }

  async wipeTenantData(tenantId: string): Promise<void> {
    await this.execute({ sql: 'DELETE FROM moderation_logs WHERE tenant_id = ?', args: [tenantId] });
    await this.execute({ sql: 'DELETE FROM user_strikes WHERE tenant_id = ?', args: [tenantId] });
    await this.execute({ sql: 'DELETE FROM group_rules WHERE tenant_id = ?', args: [tenantId] });
    await this.execute({ sql: 'DELETE FROM group_settings WHERE tenant_id = ?', args: [tenantId] });
    await this.execute({ sql: 'DELETE FROM baileys_auth WHERE tenant_id = ?', args: [tenantId] });
  }

  close(): void {
    this.client.close();
  }
}
