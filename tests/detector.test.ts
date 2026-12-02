import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import pino from 'pino';
import type { GeminiPromoClassifier } from '../src/detector/gemini.js';
import { PromoDetector } from '../src/detector/index.js';

const silentLogger = pino({ level: 'silent' });

describe('PromoDetector', () => {
  it('short-circuits on rules without calling Gemini', async () => {
    let called = false;
    const mockClassifier = {
      classify: async () => {
        called = true;
        return { isPromotion: false, confidence: 1, reason: 'mock' };
      },
    } as unknown as GeminiPromoClassifier;

    const detector = new PromoDetector(mockClassifier, silentLogger);
    const res = await detector.analyze('Join https://chat.whatsapp.com/xyz123', [], true);

    assert.equal(res.isPromotion, true);
    assert.equal(res.source, 'rules');
    assert.equal(called, false);
  });

  it('calls Gemini for uncertain messages when AI is enabled', async () => {
    const mockClassifier = {
      classify: async () => ({
        isPromotion: true,
        confidence: 0.92,
        reason: 'Gemini AI flagged as promotion',
      }),
    } as unknown as GeminiPromoClassifier;

    const detector = new PromoDetector(mockClassifier, silentLogger);
    const res = await detector.analyze('Check out my new product https://myshop.example', [], true);

    assert.equal(res.isPromotion, true);
    assert.equal(res.source, 'gemini');
    assert.equal(res.confidence, 0.92);
  });

  it('fails open if Gemini throws an error', async () => {
    const mockClassifier = {
      classify: async () => {
        throw new Error('API timeout');
      },
    } as unknown as GeminiPromoClassifier;

    const detector = new PromoDetector(mockClassifier, silentLogger);
    const res = await detector.analyze('Check out https://news.example/story', [], true);

    assert.equal(res.isPromotion, false);
  });
});
