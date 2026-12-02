import http from 'node:http';
import type { Logger } from 'pino';
import type { SessionManager } from '../bot/sessionManager.js';
import type { AppConfig } from '../config.js';
import type { PromoStore, RuleType, Tenant } from '../db/store.js';
import { DASHBOARD_HTML } from './dashboardHtml.js';

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

async function authenticate(req: http.IncomingMessage, store: PromoStore): Promise<Tenant | null> {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  if (!token) return null;
  return store.getTenantByToken(token);
}

export function createWebServer(
  config: AppConfig,
  store: PromoStore,
  sessionManager: SessionManager,
  logger: Logger
): http.Server {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const method = req.method ?? 'GET';

      if (method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(DASHBOARD_HTML);
        return;
      }

      if (method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/tenants') {
        if (config.adminMasterKey && req.headers['x-admin-key'] !== config.adminMasterKey) {
          sendJson(res, 403, { error: 'Invalid admin key' });
          return;
        }
        const body = await readJsonBody(req);
        const label = typeof body.label === 'string' ? body.label : 'My Workspace';
        const created = await store.createTenant(label);
        sendJson(res, 201, created);
        return;
      }

      const tenant = await authenticate(req, store);
      if (!tenant) {
        sendJson(res, 401, { error: 'Unauthorized: missing or invalid Bearer token' });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/me') {
        sendJson(res, 200, {
          tenant,
          session: sessionManager.getStatus(tenant.tenantId),
        });
        return;
      }

      if (method === 'PATCH' && url.pathname === '/api/me/privacy') {
        const body = await readJsonBody(req);
        const updated = await store.updateTenantPrivacy(tenant.tenantId, Boolean(body.storePreviews));
        sendJson(res, 200, { tenant: updated });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/session/connect') {
        const session = await sessionManager.startSession(tenant.tenantId);
        sendJson(res, 200, { session });
        return;
      }

      if (method === 'POST' && url.pathname === '/api/session/wipe') {
        await sessionManager.disconnectAndWipe(tenant.tenantId);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && url.pathname === '/api/groups') {
        const groups = await sessionManager.listGroups(tenant.tenantId);
        sendJson(res, 200, { groups });
        return;
      }

      const groupMatch = url.pathname.match(/^\/api\/groups\/([^/]+)(\/(rules|logs))?$/);
      if (groupMatch) {
        const groupJid = decodeURIComponent(groupMatch[1]);
        const sub = groupMatch[3];

        if (!sub && method === 'PATCH') {
          const body = await readJsonBody(req);
          const patch: Record<string, unknown> = {};
          if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
          if (typeof body.aiEnabled === 'boolean') patch.aiEnabled = body.aiEnabled;
          if (typeof body.deleteMessage === 'boolean') patch.deleteMessage = body.deleteMessage;
          if (typeof body.warnUser === 'boolean') patch.warnUser = body.warnUser;
          if (typeof body.maxStrikes === 'number' && body.maxStrikes >= 0 && body.maxStrikes <= 10) {
            patch.maxStrikes = body.maxStrikes;
          }
          const settings = await store.updateGroupSettings(tenant.tenantId, groupJid, patch);
          sendJson(res, 200, { settings });
          return;
        }

        if (sub === 'rules' && method === 'GET') {
          sendJson(res, 200, { rules: await store.listRules(tenant.tenantId, groupJid) });
          return;
        }

        if (sub === 'rules' && (method === 'POST' || method === 'DELETE')) {
          const body = await readJsonBody(req);
          const ruleType = body.ruleType as RuleType;
          const pattern = typeof body.pattern === 'string' ? body.pattern : '';
          const valid: RuleType[] = ['allow_domain', 'allow_keyword', 'block_keyword'];
          if (!valid.includes(ruleType) || !pattern.trim()) {
            sendJson(res, 400, { error: 'Invalid ruleType or pattern' });
            return;
          }
          const changed =
            method === 'POST'
              ? await store.addRule(tenant.tenantId, groupJid, ruleType, pattern)
              : await store.removeRule(tenant.tenantId, groupJid, ruleType, pattern);
          sendJson(res, 200, { changed, rules: await store.listRules(tenant.tenantId, groupJid) });
          return;
        }

        if (sub === 'logs' && method === 'GET') {
          sendJson(res, 200, { logs: await store.getRecentLogs(tenant.tenantId, groupJid) });
          return;
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      logger.error({ err }, 'HTTP request error');
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: message });
    }
  });
}
