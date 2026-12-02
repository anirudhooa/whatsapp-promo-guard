import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { handleAdminCommand } from '../src/bot/commands.js';
import { PromoStore } from '../src/db/store.js';

describe('handleAdminCommand', () => {
  let store: PromoStore;
  let tenantId: string;
  const groupJid = '123@g.us';

  beforeEach(async () => {
    store = await PromoStore.open({ dbPath: ':memory:' });
    tenantId = (await store.createTenant('Test')).tenant.tenantId;
  });

  afterEach(() => {
    store.close();
  });

  it('toggles promo and ai settings', async () => {
    const onRes = await handleAdminCommand('!promo on', '!', tenantId, groupJid, store, []);
    assert.equal(onRes.handled, true);
    assert.equal((await store.getGroupSettings(tenantId, groupJid)).enabled, true);

    const aiOff = await handleAdminCommand('!ai off', '!', tenantId, groupJid, store, []);
    assert.equal(aiOff.handled, true);
    assert.equal((await store.getGroupSettings(tenantId, groupJid)).aiEnabled, false);
  });

  it('updates max strikes and resets user strikes', async () => {
    await handleAdminCommand('!strikes 2', '!', tenantId, groupJid, store, []);
    assert.equal((await store.getGroupSettings(tenantId, groupJid)).maxStrikes, 2);

    await store.incrementStrike(tenantId, groupJid, 'spammer@s.whatsapp.net');
    await handleAdminCommand('!reset @spammer', '!', tenantId, groupJid, store, [
      'spammer@s.whatsapp.net',
    ]);
    assert.equal(await store.getStrikes(tenantId, groupJid, 'spammer@s.whatsapp.net'), 0);
  });

  it('manages allow and block rules', async () => {
    await handleAdminCommand('!allow domain docs.google.com', '!', tenantId, groupJid, store, []);
    await handleAdminCommand('!block word ponzi', '!', tenantId, groupJid, store, []);
    const rulesRes = await handleAdminCommand('!rules', '!', tenantId, groupJid, store, []);
    assert.match(rulesRes.reply ?? '', /docs\.google\.com/);
    assert.match(rulesRes.reply ?? '', /ponzi/);
  });
});
