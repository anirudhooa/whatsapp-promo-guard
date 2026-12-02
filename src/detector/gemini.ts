import { GoogleGenAI } from '@google/genai';

export interface AiClassification {
  isPromotion: boolean;
  confidence: number;
  reason: string;
}

const PROMO_INSTRUCTIONS = [
  'Is this WhatsApp group message an unsolicited promotion, advertisement, spam, referral/affiliate pitch, self-promotion, or commercial solicitation?',
  'Answer YES if the sender is advertising a product, service, course, paid group, channel, crypto/forex scheme, discount code, or asking members to DM/click to buy or join.',
  'Answer NO for normal group conversation, sharing a helpful news/tech article without selling anything, or answering someone else’s question.',
].join(' ');

export class GeminiPromoClassifier {
  private ai: GoogleGenAI;
  private model: string;

  constructor(apiKey: string, model = 'gemini-decision-1') {
    this.ai = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
    this.model = model;
  }

  async classify(messageText: string): Promise<AiClassification> {
    const result = await this.ai.decisions.create({
      model: this.model,
      input: messageText,
      questions: {
        is_promotion: {
          type: 'noul',
          instructions: PROMO_INSTRUCTIONS,
        },
      },
    });

    const answer = result.answers?.is_promotion;
    if (answer?.type === 'noul') {
      const probYes = answer.noul ?? 0;
      const confidence = answer.confidence ?? Math.max(probYes, 1 - probYes);
      const isPromotion = probYes >= 0.7;
      return {
        isPromotion,
        confidence: isPromotion ? probYes : 1 - probYes,
        reason: isPromotion
          ? `Gemini AI flagged as promotion (p=${probYes.toFixed(2)}, conf=${confidence.toFixed(2)})`
          : `Gemini AI cleared message (p=${probYes.toFixed(2)})`,
      };
    }

    return {
      isPromotion: false,
      confidence: 0,
      reason: 'Gemini AI returned no decision',
    };
  }
}
