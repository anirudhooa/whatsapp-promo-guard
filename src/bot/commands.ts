import type { PromoStore, RuleType } from '../db/store.js';

export interface CommandResult {
  handled: boolean;
  reply?: string;
}

export async function handleAdminCommand(
  text: string,
  prefix: string,
  tenantId: string,
  groupJid: string,
  store: PromoStore,
  mentionedJids: string[]
): Promise<CommandResult> {
  const trimmed = text.trim();
  if (!trimmed.startsWith(prefix)) {
    return { handled: false };
  }

  const parts = trimmed.slice(prefix.length).trim().split(/\s+/);
  const cmd = (parts[0] ?? '').toLowerCase();
  const arg1 = (parts[1] ?? '').toLowerCase();
  const rest = parts.slice(2).join(' ').trim();

  switch (cmd) {
    case 'promo': {
      if (arg1 === 'on' || arg1 === 'off') {
        const enabled = arg1 === 'on';
        await store.updateGroupSettings(tenantId, groupJid, { enabled });
        return {
          handled: true,
          reply: `🛡️ Promo Guard is now *${enabled ? 'ENABLED' : 'DISABLED'}* for this group.`,
        };
      }
      const settings = await store.getGroupSettings(tenantId, groupJid);
      return {
        handled: true,
        reply: `🛡️ Promo Guard: *${settings.enabled ? 'ON' : 'OFF'}* | AI: *${settings.aiEnabled ? 'ON' : 'OFF'}* | Max Strikes: *${settings.maxStrikes}*`,
      };
    }

    case 'ai': {
      if (arg1 !== 'on' && arg1 !== 'off') {
        return { handled: true, reply: `Usage: ${prefix}ai on | off` };
      }
      const aiEnabled = arg1 === 'on';
      await store.updateGroupSettings(tenantId, groupJid, { aiEnabled });
      return {
        handled: true,
        reply: `🤖 Gemini AI detection is now *${aiEnabled ? 'ENABLED' : 'DISABLED'}* for this group.`,
      };
    }

    case 'strikes': {
      const n = Number.parseInt(parts[1] ?? '', 10);
      if (Number.isNaN(n) || n < 0 || n > 10) {
        return {
          handled: true,
          reply: `Usage: ${prefix}strikes <0-10> (0 = delete & warn only, no auto-kick)`,
        };
      }
      await store.updateGroupSettings(tenantId, groupJid, { maxStrikes: n });
      return {
        handled: true,
        reply:
          n === 0
            ? '⚠️ Auto-kick disabled. Promotional messages will be deleted with a warning.'
            : `⚠️ Max strikes set to *${n}* before removing repeat offenders.`,
      };
    }

    case 'allow': {
      if ((arg1 !== 'domain' && arg1 !== 'word') || !rest) {
        return {
          handled: true,
          reply: `Usage: ${prefix}allow domain <example.com> OR ${prefix}allow word <phrase>`,
        };
      }
      const ruleType: RuleType = arg1 === 'domain' ? 'allow_domain' : 'allow_keyword';
      const added = await store.addRule(tenantId, groupJid, ruleType, rest);
      return {
        handled: true,
        reply: added
          ? `✅ Added ${arg1} allow rule: \`${rest.toLowerCase()}\``
          : `ℹ️ Rule already exists: \`${rest.toLowerCase()}\``,
      };
    }

    case 'block': {
      if (arg1 !== 'word' || !rest) {
        return { handled: true, reply: `Usage: ${prefix}block word <phrase>` };
      }
      const added = await store.addRule(tenantId, groupJid, 'block_keyword', rest);
      return {
        handled: true,
        reply: added
          ? `🚫 Added blocked keyword: \`${rest.toLowerCase()}\``
          : `ℹ️ Blocked keyword already exists: \`${rest.toLowerCase()}\``,
      };
    }

    case 'unrule': {
      const validTypes: RuleType[] = ['allow_domain', 'allow_keyword', 'block_keyword'];
      if (!validTypes.includes(arg1 as RuleType) || !rest) {
        return {
          handled: true,
          reply: `Usage: ${prefix}unrule <allow_domain|allow_keyword|block_keyword> <pattern>`,
        };
      }
      const removed = await store.removeRule(tenantId, groupJid, arg1 as RuleType, rest);
      return {
        handled: true,
        reply: removed
          ? `🗑️ Removed rule \`${rest.toLowerCase()}\``
          : `ℹ️ Rule not found: \`${rest.toLowerCase()}\``,
      };
    }

    case 'rules': {
      const rules = await store.listRules(tenantId, groupJid);
      if (rules.length === 0) {
        return { handled: true, reply: '📜 No custom rules configured for this group.' };
      }
      const lines = rules.map((r) => `• [${r.ruleType}] \`${r.pattern}\``);
      return { handled: true, reply: `📜 *Active Rules:*\n${lines.join('\n')}` };
    }

    case 'reset': {
      const targetJid = mentionedJids[0];
      if (!targetJid) {
        return { handled: true, reply: `Usage: ${prefix}reset @user` };
      }
      await store.resetStrikes(tenantId, groupJid, targetJid);
      return {
        handled: true,
        reply: `🔄 Strikes reset for @${targetJid.split('@')[0]}.`,
      };
    }

    case 'stats': {
      const stats = await store.getGroupStats(tenantId, groupJid);
      return {
        handled: true,
        reply: [
          '📊 *Promo Guard Stats*',
          `• Total blocked: *${stats.totalBlocked}*`,
          `• Caught by rules: *${stats.byRules}*`,
          `• Caught by Gemini AI: *${stats.byAi}*`,
          `• Unique offenders: *${stats.uniqueOffenders}*`,
        ].join('\n'),
      };
    }

    case 'help': {
      return {
        handled: true,
        reply: [
          '🛡️ *Promo Guard Admin Commands*',
          `• \`${prefix}promo on|off\` — Enable/disable protection`,
          `• \`${prefix}ai on|off\` — Toggle Gemini AI detection`,
          `• \`${prefix}strikes <0-10>\` — Strikes before kick (0 = no kick)`,
          `• \`${prefix}allow domain <host>\` — Whitelist a domain`,
          `• \`${prefix}allow word <phrase>\` — Whitelist a phrase`,
          `• \`${prefix}block word <phrase>\` — Block a phrase`,
          `• \`${prefix}unrule <type> <pattern>\` — Remove a rule`,
          `• \`${prefix}rules\` — List active rules`,
          `• \`${prefix}reset @user\` — Reset user strikes`,
          `• \`${prefix}stats\` — View moderation stats`,
        ].join('\n'),
      };
    }

    default:
      return { handled: false };
  }
}
