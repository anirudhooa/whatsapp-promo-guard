import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { useDbAuthState } from '../src/bot/dbAuthState.js';
import { PromoStore } from '../src/db/store.js';

describe('useDbAuthState', () => {
  let store: PromoStore;
  let tenantId: string;

  beforeEach(async () => {
    store = await PromoStore.open({ dbPath: ':memory:' });
    tenantId = (await store.createTenant('Auth Test')).tenant.tenantId;
  });

  afterEach(() => {
    store.close();
  });

  it('persists creds and Signal keys across reloads', async () => {
    const auth1 = await useDbAuthState(store, tenantId);
    auth1.state.creds.me = { id: '919876543210:1@s.whatsapp.net', name: 'Owner' };
    await auth1.saveCreds();
    await auth1.state.keys.set({
      'pre-key': { '1': { public: Buffer.from([1, 2, 3]), private: Buffer.from([4, 5, 6]) } },
    });

    assert.deepEqual(await store.listAuthTenants(), [tenantId]);

    const auth2 = await useDbAuthState(store, tenantId);
    assert.equal(auth2.state.creds.me?.id, '919876543210:1@s.whatsapp.net');
    const keys = await auth2.state.keys.get('pre-key', ['1']);
    assert.ok(keys['1']);
  });
});
