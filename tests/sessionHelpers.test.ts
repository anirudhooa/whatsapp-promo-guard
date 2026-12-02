import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getOwnerJids, isParticipantAdmin, normalizeJid } from '../src/bot/sessionManager.js';

describe('sessionManager JID helpers', () => {
  it('strips device suffix while preserving server domain', () => {
    assert.equal(normalizeJid('919876543210:12@s.whatsapp.net'), '919876543210@s.whatsapp.net');
    assert.equal(normalizeJid('123456789012345:4@lid'), '123456789012345@lid');
    assert.equal(normalizeJid('919876543210'), '919876543210@s.whatsapp.net');
  });

  it('detects admin status across phone JID, LID, creds.me, and isAdmin flag', () => {
    const ownerJids = getOwnerJids(
      { id: '919876543210:12@s.whatsapp.net' },
      { id: '919876543210:12@s.whatsapp.net', lid: '123456789012345:4@lid' }
    );

    assert.equal(
      isParticipantAdmin([{ id: '919876543210@s.whatsapp.net', admin: 'admin' }], ownerJids),
      true
    );
    assert.equal(
      isParticipantAdmin([{ id: '123456789012345@lid', admin: 'superadmin' }], ownerJids),
      true
    );
    assert.equal(
      isParticipantAdmin([{ id: '123456789012345@lid', isAdmin: true }], ownerJids),
      true
    );
    assert.equal(
      isParticipantAdmin([{ id: '999@lid', jid: '919876543210@s.whatsapp.net', admin: 'admin' }], ownerJids),
      true
    );
    assert.equal(
      isParticipantAdmin([{ id: '919876543210@s.whatsapp.net', admin: null }], ownerJids),
      false
    );
  });
});
