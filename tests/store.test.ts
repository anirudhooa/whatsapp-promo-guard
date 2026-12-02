import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { PromoStore } from '../src/db/store.js';

describe('PromoStore', () => {
  let store: PromoStore;
  let tenantId: string;

  beforeEach(async () => {
    store = await PromoStore.open({ dbPath: ':memory:' });
    tenantId = (await store.createTenant('Test Workspace')).tenant.tenantId;
  });

  afterEach(() => {
    store.close();
  });

  it('creates tenant and authenticates by token', async () => {
    const { tenant, accessToken } = await store.createTenant('Hostel Group');
    const found = await store.getTenantByToken(accessToken);
    assert.equal(found?.tenantId, tenant.tenantId);
    assert.equal(found?.storePreviews, false);
    assert.equal(await store.getTenantByToken('invalid-token'), null);
  });

  it('creates opt-in default settings (enabled=false) and updates them', async () => {
    const initial = await store.getGroupSettings(tenantId, '123@g.us');
    assert.equal(initial.enabled, false);
    assert.equal(initial.aiEnabled, true);
    assert.equal(initial.maxStrikes, 3);

    const updated = await store.updateGroupSettings(tenantId, '123@g.us', {
      enabled: true,
      maxStrikes: 5,
    });
    assert.equal(updated.enabled, true);
    assert.equal(updated.maxStrikes, 5);
  });

  it('adds, lists, and removes rules', async () => {
    assert.equal(await store.addRule(tenantId, '123@g.us', 'allow_domain', 'Example.COM'), true);
    assert.equal(await store.addRule(tenantId, '123@g.us', 'allow_domain', 'example.com'), false);

    const rules = await store.listRules(tenantId, '123@g.us');
    assert.equal(rules.length, 1);
    assert.equal(rules[0].pattern, 'example.com');

    assert.equal(await store.removeRule(tenantId, '123@g.us', 'allow_domain', 'example.com'), true);
    assert.equal((await store.listRules(tenantId, '123@g.us')).length, 0);
  });

  it('tracks and resets user strikes', async () => {
    assert.equal(await store.incrementStrike(tenantId, '123@g.us', 'u1@s.whatsapp.net'), 1);
    assert.equal(await store.incrementStrike(tenantId, '123@g.us', 'u1@s.whatsapp.net'), 2);
    assert.equal(await store.getStrikes(tenantId, '123@g.us', 'u1@s.whatsapp.net'), 2);

    await store.resetStrikes(tenantId, '123@g.us', 'u1@s.whatsapp.net');
    assert.equal(await store.getStrikes(tenantId, '123@g.us', 'u1@s.whatsapp.net'), 0);
  });

  it('hides message previews by default and wipes tenant data', async () => {
    await store.logModeration({
      tenantId,
      groupJid: '123@g.us',
      userJid: 'u1@s.whatsapp.net',
      messagePreview: 'Secret spam text',
      reason: 'Invite link',
      source: 'rules',
      confidence: 0.98,
      actionTaken: 'deleted+warned',
    });

    const logs = await store.getRecentLogs(tenantId, '123@g.us');
    assert.equal(logs[0].messagePreview, '[preview hidden for privacy]');

    await store.updateTenantPrivacy(tenantId, true);
    await store.logModeration({
      tenantId,
      groupJid: '123@g.us',
      userJid: 'u2@s.whatsapp.net',
      messagePreview: 'Visible spam text',
      reason: 'AI promo',
      source: 'gemini',
      confidence: 0.91,
      actionTaken: 'deleted+warned',
    });

    const stats = await store.getGroupStats(tenantId, '123@g.us');
    assert.equal(stats.totalBlocked, 2);

    const allStats = await store.getAllGroupStats(tenantId);
    assert.equal(allStats.get('123@g.us')?.totalBlocked, 2);

    await store.wipeTenantData(tenantId);
    assert.equal((await store.getGroupStats(tenantId, '123@g.us')).totalBlocked, 0);
  });

  it('auto-migrates legacy single-tenant schema without tenant_id', async () => {
    const tmpDb = path.join(os.tmpdir(), `pg-legacy-${Date.now()}.db`);

    const legacy = new DatabaseSync(tmpDb);
    legacy.exec(`
      CREATE TABLE group_settings (
        group_jid TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1
      );
    `);
    legacy.close();

    const migrated = await PromoStore.open({ dbPath: tmpDb });
    const { tenant } = await migrated.createTenant('Migrated');
    const settings = await migrated.getGroupSettings(tenant.tenantId, '123@g.us');
    assert.equal(settings.enabled, false);
    migrated.close();
    fs.rmSync(tmpDb, { force: true });
  });
});
