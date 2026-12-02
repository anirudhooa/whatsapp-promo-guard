import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GroupRule } from '../src/db/store.js';
import { evaluateRules } from '../src/detector/rules.js';

const NO_RULES: GroupRule[] = [];

describe('evaluateRules', () => {
  it('blocks WhatsApp group invite links', () => {
    const res = evaluateRules('Join our trading group https://chat.whatsapp.com/AbCdEf123456', NO_RULES);
    assert.equal(res.verdict, 'block');
    assert.match(res.reason, /WhatsApp group invite/);
  });

  it('blocks Telegram and Discord invite links', () => {
    assert.equal(evaluateRules('Check https://t.me/my_signals_channel', NO_RULES).verdict, 'block');
    assert.equal(evaluateRules('Join https://discord.gg/promo123', NO_RULES).verdict, 'block');
  });

  it('blocks URL shorteners', () => {
    const res = evaluateRules('Check this out: https://bit.ly/3xPromo', NO_RULES);
    assert.equal(res.verdict, 'block');
    assert.match(res.reason, /shortener/i);
  });

  it('blocks combined promotional call-to-action + external link', () => {
    const res = evaluateRules('Buy now at https://example-shop.com/deal', NO_RULES);
    assert.equal(res.verdict, 'block');
  });

  it('blocks multiple promotional phrases even without links', () => {
    const res = evaluateRules(
      'Limited time offer! DM me for price and use my referral code SAVE50',
      NO_RULES
    );
    assert.equal(res.verdict, 'block');
  });

  it('respects group allow_domain and allow_keyword rules', () => {
    const rules: GroupRule[] = [
      { id: 1, groupJid: 'g@g.us', ruleType: 'allow_domain', pattern: 'github.com', createdAt: '' },
      { id: 2, groupJid: 'g@g.us', ruleType: 'allow_keyword', pattern: 'hiring', createdAt: '' },
    ];
    assert.equal(
      evaluateRules('Check out this repo https://github.com/nodejs/node', rules).verdict,
      'allow'
    );
    assert.equal(
      evaluateRules('We are hiring a backend engineer, DM me for details', rules).verdict,
      'allow'
    );
  });

  it('respects group block_keyword rules', () => {
    const rules: GroupRule[] = [
      { id: 1, groupJid: 'g@g.us', ruleType: 'block_keyword', pattern: 'dropshipping', createdAt: '' },
    ];
    assert.equal(evaluateRules('Learn dropshipping today', rules).verdict, 'block');
  });

  it('marks unallowed external URLs without promo phrases as uncertain for AI', () => {
    const res = evaluateRules('Here is an interesting article https://someblog.example/post', NO_RULES);
    assert.equal(res.verdict, 'uncertain');
  });

  it('blocks local seller / hostel delivery promos', () => {
    const msg1 =
      'DM to order 🏋️🚚 all hostel delivery, law gate and green valley delivery also available. Best prices and stock available. By Manthan Gugnani. Pro.tein_point.';
    const msg2 =
      '🔥 FRESH STOCK AVAILABLE!\n\n~ Special deals on combo orders.\n~ Delivery at Law Gate, Green Valley & LPU Hostels.\n\n📍 Our hostel is Block 41, NOT BH5.\n\nDM NOW TO BOOK! 🖤🫂';

    assert.equal(evaluateRules(msg1, NO_RULES).verdict, 'block');
    assert.equal(evaluateRules(msg2, NO_RULES).verdict, 'block');
  });

  it('allows normal group conversation', () => {
    assert.equal(evaluateRules('Hey everyone, what time is the meetup tomorrow?', NO_RULES).verdict, 'allow');
  });
});
