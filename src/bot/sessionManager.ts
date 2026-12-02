import {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  type GroupMetadata,
  type WASocket,
} from '@whiskeysockets/baileys';
import type { Logger } from 'pino';
import QRCode from 'qrcode';
import type { AppConfig } from '../config.js';
import type { GroupSettings, GroupStats, PromoStore } from '../db/store.js';
import type { PromoDetector } from '../detector/index.js';
import { handleAdminCommand } from './commands.js';
import { useDbAuthState } from './dbAuthState.js';
import { extractMessageText } from './messageText.js';

export type SessionStatus = 'disconnected' | 'connecting' | 'qr' | 'connected' | 'logged_out';

export interface SessionSnapshot {
  tenantId: string;
  status: SessionStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
}

export interface ManagedGroupView {
  groupJid: string;
  subject: string;
  participantCount: number;
  isOwnerAdmin: boolean;
  settings: GroupSettings;
  stats: GroupStats;
}

interface CachedGroup {
  data: GroupMetadata;
  expiresAt: number;
}

interface TenantSession {
  tenantId: string;
  status: SessionStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  socket: WASocket | null;
  stopping: boolean;
  groupCache: Map<string, CachedGroup>;
}

const GROUP_CACHE_TTL_MS = 60_000;

export function normalizeJid(jid: string): string {
  const [userPart, serverPart] = jid.split('@');
  const bareUser = userPart.split(':')[0];
  return `${bareUser}@${serverPart || 's.whatsapp.net'}`;
}

export function getOwnerJids(
  user: { id?: string; lid?: string } | undefined,
  credsMe?: { id?: string; lid?: string } | undefined
): Set<string> {
  const jids = new Set<string>();
  for (const source of [user, credsMe]) {
    if (source?.id) jids.add(normalizeJid(source.id));
    if (source?.lid) jids.add(normalizeJid(source.lid));
  }
  return jids;
}

export function isParticipantAdmin(
  participants: Array<{
    id: string;
    jid?: string;
    lid?: string;
    phoneNumber?: string;
    admin?: string | null;
    isAdmin?: boolean;
    isSuperAdmin?: boolean;
  }>,
  ownerJids: Set<string>,
  groupOwner?: string,
  groupOwnerJid?: string
): boolean {
  if (groupOwner && ownerJids.has(normalizeJid(groupOwner))) return true;
  if (groupOwnerJid && ownerJids.has(normalizeJid(groupOwnerJid))) return true;

  const match = participants.find((p) => {
    if (ownerJids.has(normalizeJid(p.id))) return true;
    if (p.jid && ownerJids.has(normalizeJid(p.jid))) return true;
    if (p.lid && ownerJids.has(normalizeJid(p.lid))) return true;
    if (p.phoneNumber && ownerJids.has(normalizeJid(p.phoneNumber))) return true;
    return false;
  });
  return (
    match?.admin === 'admin' ||
    match?.admin === 'superadmin' ||
    Boolean(match?.isAdmin) ||
    Boolean(match?.isSuperAdmin)
  );
}

export class SessionManager {
  private sessions = new Map<string, TenantSession>();

  constructor(
    private config: AppConfig,
    private store: PromoStore,
    private detector: PromoDetector,
    private logger: Logger
  ) {}

  async restoreExistingSessions(): Promise<void> {
    const tenantIds = await this.store.listAuthTenants();
    for (const tenantId of tenantIds) {
      this.logger.info({ tenantId }, 'Restoring existing WhatsApp session from database');
      void this.startSession(tenantId);
    }
  }

  getStatus(tenantId: string): SessionSnapshot {
    const session = this.sessions.get(tenantId);
    if (!session) {
      return {
        tenantId,
        status: 'disconnected',
        qrDataUrl: null,
        phoneNumber: null,
      };
    }
    return {
      tenantId: session.tenantId,
      status: session.status,
      qrDataUrl: session.qrDataUrl,
      phoneNumber: session.phoneNumber,
    };
  }

  async startSession(tenantId: string): Promise<SessionSnapshot> {
    const existing = this.sessions.get(tenantId);
    if (existing && (existing.status === 'connected' || existing.status === 'connecting' || existing.status === 'qr')) {
      return this.getStatus(tenantId);
    }

    const session: TenantSession = {
      tenantId,
      status: 'connecting',
      qrDataUrl: null,
      phoneNumber: null,
      socket: null,
      stopping: false,
      groupCache: new Map(),
    };
    this.sessions.set(tenantId, session);

    await this.connectTenant(session);
    return this.getStatus(tenantId);
  }

  private async connectTenant(session: TenantSession): Promise<void> {
    const { state, saveCreds } = await useDbAuthState(this.store, session.tenantId);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch (err) {
      this.logger.warn({ err }, 'Failed to fetch latest Baileys version; using bundled default');
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: this.logger.child({ module: 'baileys', tenantId: session.tenantId }),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 60_000,
    });

    session.socket = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        try {
          session.qrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 260 });
          session.status = 'qr';
        } catch (err) {
          this.logger.warn({ err, tenantId: session.tenantId }, 'Failed to render QR data URL');
        }
      }

      if (connection === 'open') {
        session.status = 'connected';
        session.qrDataUrl = null;
        session.phoneNumber = sock.user?.id ? normalizeJid(sock.user.id).split('@')[0] : null;
        this.logger.info(
          { tenantId: session.tenantId, phoneNumber: session.phoneNumber },
          'Tenant WhatsApp connected'
        );
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)
          ?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const shouldReconnect = !session.stopping && !isLoggedOut;

        session.qrDataUrl = null;
        session.status = isLoggedOut ? 'logged_out' : 'disconnected';

        this.logger.warn(
          { tenantId: session.tenantId, statusCode, shouldReconnect },
          'Tenant WhatsApp connection closed'
        );

        if (shouldReconnect) {
          setTimeout(() => {
            if (!session.stopping) {
              session.status = 'connecting';
              void this.connectTenant(session);
            }
          }, 3000);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        if (!msg.message) continue;

        const groupJid = msg.key.remoteJid;
        if (!groupJid || !groupJid.endsWith('@g.us')) continue;

        const text = extractMessageText(msg.message);
        if (!text.trim()) continue;

        const metadata = await this.getGroupMetadata(session, sock, groupJid);
        const ownerJids = getOwnerJids(sock.user, sock.authState?.creds?.me);
        const ownerJid = sock.user?.id ? normalizeJid(sock.user.id) : '';
        const senderRaw = msg.key.fromMe ? ownerJid : msg.key.participant;
        if (!senderRaw) continue;
        const senderJid = normalizeJid(senderRaw);

        const senderParticipant = metadata?.participants.find(
          (p) => normalizeJid(p.id) === senderJid
        );

        const isSenderAdmin =
          Boolean(msg.key.fromMe) ||
          senderParticipant?.admin === 'admin' ||
          senderParticipant?.admin === 'superadmin' ||
          Boolean(senderParticipant?.isAdmin) ||
          Boolean(senderParticipant?.isSuperAdmin);
        const isOwnerAdmin = metadata
          ? isParticipantAdmin(
              metadata.participants,
              ownerJids,
              metadata.owner,
              metadata.ownerJid
            )
          : false;

        // 1. Admin commands (owner or group admins can configure via chat)
        if (isSenderAdmin && text.trim().startsWith(this.config.commandPrefix)) {
          const mentionedJids =
            msg.message.extendedTextMessage?.contextInfo?.mentionedJid ?? [];
          const cmdResult = await handleAdminCommand(
            text,
            this.config.commandPrefix,
            session.tenantId,
            groupJid,
            this.store,
            mentionedJids
          );
          if (cmdResult.handled) {
            if (cmdResult.reply) {
              await sock.sendMessage(
                groupJid,
                { text: cmdResult.reply, mentions: mentionedJids },
                { quoted: msg }
              );
            }
            continue;
          }
        }

        // Never moderate the account owner or group admins
        if (msg.key.fromMe || isSenderAdmin) continue;

        const settings = await this.store.getGroupSettings(session.tenantId, groupJid);
        if (!settings.enabled) continue;

        const rules = await this.store.listRules(session.tenantId, groupJid);
        const result = await this.detector.analyze(text, rules, settings.aiEnabled);
        if (!result.isPromotion) continue;

        const actions: string[] = [];

        if (settings.deleteMessage && isOwnerAdmin) {
          try {
            await sock.sendMessage(groupJid, { delete: msg.key });
            actions.push('deleted');
          } catch (err) {
            this.logger.warn({ err, groupJid }, 'Failed to delete promotional message');
          }
        } else if (settings.deleteMessage && !isOwnerAdmin) {
          actions.push('delete_skipped_not_admin');
        }

        const strikes = await this.store.incrementStrike(session.tenantId, groupJid, senderJid);
        const senderTag = senderJid.split('@')[0];

        if (settings.warnUser) {
          const maxLabel = settings.maxStrikes > 0 ? String(settings.maxStrikes) : '∞';
          const warningText = settings.warnTemplate
            .replace('{user}', senderTag)
            .replace('{strikes}', String(strikes))
            .replace('{max}', maxLabel);

          await sock.sendMessage(groupJid, {
            text: warningText,
            mentions: [senderJid],
          });
          actions.push('warned');
        }

        if (settings.maxStrikes > 0 && strikes >= settings.maxStrikes && isOwnerAdmin) {
          try {
            await sock.groupParticipantsUpdate(groupJid, [senderJid], 'remove');
            await this.store.resetStrikes(session.tenantId, groupJid, senderJid);
            actions.push('kicked');
            await sock.sendMessage(groupJid, {
              text: `🚫 Removed @${senderTag} after reaching ${settings.maxStrikes} promotional spam strikes.`,
              mentions: [senderJid],
            });
          } catch (err) {
            this.logger.warn({ err, groupJid, senderJid }, 'Failed to remove repeat offender');
          }
        }

        const actionTaken = actions.join('+') || 'logged';
        await this.store.logModeration({
          tenantId: session.tenantId,
          groupJid,
          userJid: senderJid,
          messageId: msg.key.id ?? undefined,
          messagePreview: text,
          reason: result.reason,
          source: result.source,
          confidence: result.confidence,
          actionTaken,
        });
      }
    });
  }

  private async getGroupMetadata(
    session: TenantSession,
    sock: WASocket,
    groupJid: string
  ): Promise<GroupMetadata | null> {
    const cached = session.groupCache.get(groupJid);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    try {
      const metadata = await sock.groupMetadata(groupJid);
      session.groupCache.set(groupJid, {
        data: metadata,
        expiresAt: Date.now() + GROUP_CACHE_TTL_MS,
      });
      return metadata;
    } catch (err) {
      this.logger.warn({ err, groupJid }, 'Failed to fetch group metadata');
      return null;
    }
  }

  async listGroups(tenantId: string): Promise<ManagedGroupView[]> {
    const session = this.sessions.get(tenantId);
    if (!session || session.status !== 'connected' || !session.socket) {
      return [];
    }

    try {
      const groupsMap = await session.socket.groupFetchAllParticipating();
      const ownerJids = getOwnerJids(session.socket.user, session.socket.authState?.creds?.me);
      const [settingsMap, statsMap] = await Promise.all([
        this.store.getAllGroupSettings(tenantId),
        this.store.getAllGroupStats(tenantId),
      ]);

      const groups = Object.values(groupsMap)
        .filter((g) => isParticipantAdmin(g.participants, ownerJids, g.owner, g.ownerJid))
        .map((g) => ({
          groupJid: g.id,
          subject: g.subject,
          participantCount: g.participants.length,
          isOwnerAdmin: true,
          settings:
            settingsMap.get(g.id) ?? this.store.defaultGroupSettings(tenantId, g.id),
          stats: statsMap.get(g.id) ?? {
            totalBlocked: 0,
            byRules: 0,
            byAi: 0,
            uniqueOffenders: 0,
          },
        }));

      return groups.sort((a, b) => a.subject.localeCompare(b.subject));
    } catch (err) {
      this.logger.warn({ err, tenantId }, 'Failed to fetch participating groups');
      return [];
    }
  }

  async disconnectAndWipe(tenantId: string): Promise<void> {
    const session = this.sessions.get(tenantId);
    if (session) {
      session.stopping = true;
      try {
        if (session.status === 'connected' && session.socket) {
          await session.socket.logout();
        }
      } catch (err) {
        this.logger.warn({ err, tenantId }, 'Logout error during wipe (continuing cleanup)');
      }
      session.socket?.end(undefined);
      this.sessions.delete(tenantId);
    }

    await this.store.wipeTenantData(tenantId);
  }

  async stopAll(): Promise<void> {
    for (const session of this.sessions.values()) {
      session.stopping = true;
      session.socket?.end(undefined);
    }
    this.sessions.clear();
  }
}
