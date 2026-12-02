import type { Logger } from 'pino';
import type { GroupRule } from '../db/store.js';
import type { GeminiPromoClassifier } from './gemini.js';
import { redactPii } from './redact.js';
import { evaluateRules } from './rules.js';

export interface DetectionResult {
  isPromotion: boolean;
  source: 'rules' | 'gemini';
  confidence: number;
  reason: string;
}

export class PromoDetector {
  constructor(
    private classifier: GeminiPromoClassifier | null,
    private logger: Logger
  ) {}

  async analyze(
    text: string,
    groupRules: GroupRule[],
    aiEnabled: boolean
  ): Promise<DetectionResult> {
    const ruleResult = evaluateRules(text, groupRules);

    if (ruleResult.verdict === 'block') {
      return {
        isPromotion: true,
        source: 'rules',
        confidence: ruleResult.confidence,
        reason: ruleResult.reason,
      };
    }

    if (ruleResult.verdict === 'allow') {
      return {
        isPromotion: false,
        source: 'rules',
        confidence: ruleResult.confidence,
        reason: ruleResult.reason,
      };
    }

    // Uncertain: consult Gemini AI if configured and enabled for this group
    if (aiEnabled && this.classifier) {
      try {
        const sanitized = redactPii(text);
        const aiResult = await this.classifier.classify(sanitized);
        return {
          isPromotion: aiResult.isPromotion,
          source: 'gemini',
          confidence: aiResult.confidence,
          reason: aiResult.reason,
        };
      } catch (err) {
        this.logger.warn({ err }, 'Gemini classification failed; failing open');
      }
    }

    return {
      isPromotion: false,
      source: 'rules',
      confidence: ruleResult.confidence,
      reason: `${ruleResult.reason} (AI skipped/unavailable)`,
    };
  }
}
