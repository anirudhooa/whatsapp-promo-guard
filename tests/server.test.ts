import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import pino from 'pino';
import type { SessionManager } from '../src/bot/sessionManager.js';
import type { AppConfig } from '../src/config.js';
import { PromoStore } from '../src/db/store.js';
import { createWebServer } from '../src/web/server.js';

describe('Web Server API', () => {
  let store: PromoStore;
  let baseUrl: string;
  let server: ReturnType<typeof createWebServer>;
  let wipedTenant: string | null = null;

  beforeEach(async () => {
    store = await PromoStore.open({ dbPath: ':memory:' });
    wipedTenant = null;

    const mockSessionManager = {
      getStatus: (tenantId: string) => ({
        tenantId,
        status: 'disconnected',
        qrDataUrl: null,
        phoneNumber: null,
      }),
      startSession: async (tenantId: string) => ({
        tenantId,
        status: 'qr',
        qrDataUrl: 'data:image/png;base64,abc',
        phoneNumber: null,
      }),
      listGroups: async () => [],
      disconnectAndWipe: async (tenantId: string) => {
        wipedTenant = tenantId;
        await store.wipeTenantData(tenantId);
      },
    } as unknown as SessionManager;

    const config: AppConfig = {
      geminiDecisionModel: 'gemini-decision-1',
      dbPath: ':memory:',
      sessionsDir: '/tmp/pg-test-sessions',
      commandPrefix: '!',
      logLevel: 'silent',
      port: 0,
    };

    server = createWebServer(config, store, mockSessionManager, pino({ level: 'silent' }));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
  });

  it('creates tenant, updates privacy & group settings, and wipes data', async () => {
    const createRes = await fetch(`${baseUrl}/api/tenants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'LPU Group' }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { tenant: { tenantId: string }; accessToken: string };

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${created.accessToken}`,
    };

    const meRes = await fetch(`${baseUrl}/api/me`, { headers: authHeaders });
    assert.equal(meRes.status, 200);

    const groupPatch = await fetch(`${baseUrl}/api/groups/${encodeURIComponent('123@g.us')}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ enabled: true, maxStrikes: 2 }),
    });
    assert.equal(groupPatch.status, 200);
    assert.equal((await store.getGroupSettings(created.tenant.tenantId, '123@g.us')).enabled, true);

    const wipeRes = await fetch(`${baseUrl}/api/session/wipe`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(wipeRes.status, 200);
    assert.equal(wipedTenant, created.tenant.tenantId);
  });
});
