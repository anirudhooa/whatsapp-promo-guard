import type { GroupRule } from '../db/store.js';

export type RuleVerdict = 'block' | 'allow' | 'uncertain';

export interface RuleEvaluation {
  verdict: RuleVerdict;
  reason: string;
  confidence: number;
}

const INVITE_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /https?:\/\/chat\.whatsapp\.com\/[a-z0-9]+/i, label: 'WhatsApp group invite link' },
  { regex: /https?:\/\/(www\.)?whatsapp\.com\/channel\/[a-z0-9]+/i, label: 'WhatsApp channel link' },
  { regex: /https?:\/\/(t\.me|telegram\.me)\/[a-z0-9_+/]+/i, label: 'Telegram invite/channel link' },
  { regex: /https?:\/\/discord\.(gg|com\/invite)\/[a-z0-9-]+/i, label: 'Discord invite link' },
];

const SHORTENER_DOMAINS = new Set([
  'bit.ly',
  'tinyurl.com',
  'cutt.ly',
  'rb.gy',
  'is.gd',
  'shorturl.at',
  't.co',
  'linktr.ee',
  'goo.gl',
]);

const PROMO_PHRASES: RegExp[] = [
  /\b(dm|inbox|message|msg|text|whatsapp)\s+(me\s+|us\s+|now\s+)?(for|to)\s+(price|prices|order|orders|book|booking|details|buy|earn|join)\b/i,
  /\b(join\s+(my|our)\s+(group|channel|community|telegram|whatsapp))\b/i,
  /\b(use\s+(my|this)\s+(referral|promo|coupon)\s+code)\b/i,
  /\b(limited\s+time\s+offer|act\s+now|hurry\s+up|last\s+chance)\b/i,
  /\b(earn\s+(money|cash|\$\d+|₹\d+)\s+(daily|weekly|from\s+home|online))\b/i,
  /\b(guaranteed\s+(profit|returns|income)|100%\s+profit)\b/i,
  /\b(crypto\s+signals?|forex\s+signals?|binary\s+options?)\b/i,
  /\b(subscribe\s+to\s+my\s+(channel|youtube)|follow\s+my\s+(page|instagram|ig))\b/i,
  /\b(click\s+(the\s+)?link\s+(below|above)|link\s+in\s+bio)\b/i,
  /\b(buy\s+now|order\s+now|flat\s+\d+%\s+off|mega\s+sale|flash\s+sale)\b/i,
  /\b(fresh\s+stock|stock\s+available|in\s+stock\s+now|limited\s+stock)\b/i,
  /\b(best\s+prices?|special\s+deals?|combo\s+(deal|deals|offer|offers|order|orders))\b/i,
  /\b(delivery\s+(also\s+)?available|home\s+delivery|hostel\s+delivery|cash\s+on\s+delivery|delivery\s+at)\b/i,
];

const URL_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;

function extractDomains(text: string): string[] {
  const matches = text.match(URL_REGEX) ?? [];
  const domains: string[] = [];
  for (const raw of matches) {
    try {
      const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
      domains.push(host);
    } catch {
      // Ignore malformed URLs
    }
  }
  return domains;
}

export function evaluateRules(text: string, groupRules: GroupRule[]): RuleEvaluation {
  const trimmed = text.trim();
  if (!trimmed) {
    return { verdict: 'allow', reason: 'Empty message', confidence: 1 };
  }

  const lower = trimmed.toLowerCase();
  const allowKeywords = groupRules.filter((r) => r.ruleType === 'allow_keyword');
  const allowDomains = new Set(
    groupRules.filter((r) => r.ruleType === 'allow_domain').map((r) => r.pattern)
  );
  const blockKeywords = groupRules.filter((r) => r.ruleType === 'block_keyword');

  // 1. Explicit group block keywords
  for (const rule of blockKeywords) {
    if (lower.includes(rule.pattern)) {
      return {
        verdict: 'block',
        reason: `Matched blocked keyword: "${rule.pattern}"`,
        confidence: 0.99,
      };
    }
  }

  // 2. Explicit group allow keywords
  for (const rule of allowKeywords) {
    if (lower.includes(rule.pattern)) {
      return {
        verdict: 'allow',
        reason: `Matched allowed keyword: "${rule.pattern}"`,
        confidence: 0.95,
      };
    }
  }

  // 3. Invite links (WhatsApp, Telegram, Discord)
  for (const { regex, label } of INVITE_PATTERNS) {
    if (regex.test(trimmed)) {
      return {
        verdict: 'block',
        reason: `Detected ${label}`,
        confidence: 0.98,
      };
    }
  }

  // 4. URLs & shorteners
  const domains = extractDomains(trimmed);
  const unallowedDomains = domains.filter((d) => !allowDomains.has(d));

  for (const domain of unallowedDomains) {
    if (SHORTENER_DOMAINS.has(domain)) {
      return {
        verdict: 'block',
        reason: `Detected URL shortener (${domain})`,
        confidence: 0.94,
      };
    }
  }

  // 5. Promotional phrase matches
  const matchedPhrases = PROMO_PHRASES.filter((rx) => rx.test(trimmed)).length;

  if (matchedPhrases >= 2) {
    return {
      verdict: 'block',
      reason: `Matched ${matchedPhrases} promotional spam patterns`,
      confidence: 0.95,
    };
  }

  if (matchedPhrases >= 1 && unallowedDomains.length > 0) {
    return {
      verdict: 'block',
      reason: 'Promotional call-to-action combined with external link',
      confidence: 0.93,
    };
  }

  // 6. Ambiguous signals -> hand off to Gemini AI
  if (matchedPhrases === 1 || unallowedDomains.length > 0) {
    return {
      verdict: 'uncertain',
      reason:
        unallowedDomains.length > 0
          ? `Contains external link (${unallowedDomains[0]})`
          : 'Contains potential promotional phrasing',
      confidence: 0.5,
    };
  }

  // Longer unsolicited pitches (e.g., > 100 chars with commercial/currency signals)
  if (
    trimmed.length > 100 &&
    /[$₹€£%]|\b(offer|service|course|marketing|agency|brand|order|delivery|stock|price|book|deal)\b/i.test(
      trimmed
    )
  ) {
    return {
      verdict: 'uncertain',
      reason: 'Commercial-sounding message',
      confidence: 0.5,
    };
  }

  return {
    verdict: 'allow',
    reason: 'No promotional signals detected',
    confidence: 0.95,
  };
}
