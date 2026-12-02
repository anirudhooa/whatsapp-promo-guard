import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { redactPii } from '../src/detector/redact.js';

describe('redactPii', () => {
  it('strips phone numbers, emails, and @mentions while keeping promo text and URLs', () => {
    const input = 'Contact @manthan at +91 98765 43210 or sales@example.com for https://myshop.example deals';
    const output = redactPii(input);

    assert.equal(output.includes('98765'), false);
    assert.equal(output.includes('sales@example.com'), false);
    assert.equal(output.includes('@manthan'), false);
    assert.match(output, /\[PHONE\]/);
    assert.match(output, /\[EMAIL\]/);
    assert.match(output, /@\[USER\]/);
    assert.match(output, /https:\/\/myshop\.example/);
  });
});
