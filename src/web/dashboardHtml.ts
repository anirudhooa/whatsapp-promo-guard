export const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>WhatsApp Promo Guard — Admin Control Panel</title>
  <style>
    :root {
      --bg: #0b1118;
      --surface: #121a24;
      --surface-2: #182230;
      --border: #253244;
      --text: #e6edf5;
      --muted: #93a4b8;
      --accent: #22c55e;
      --accent-dim: rgba(34, 197, 94, 0.14);
      --danger: #ef4444;
      --warn: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container { max-width: 980px; margin: 0 auto; padding: 28px 18px 60px; }
    header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 24px; }
    h1 { margin: 0; font-size: 1.5rem; }
    .sub { color: var(--muted); font-size: 0.92rem; margin-top: 4px; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 20px;
      margin-bottom: 18px;
    }
    .privacy-banner {
      background: linear-gradient(135deg, rgba(34,197,94,0.12), rgba(18,26,36,0.9));
      border: 1px solid rgba(34,197,94,0.35);
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 600;
      background: var(--surface-2);
      border: 1px solid var(--border);
    }
    .pill.ok { background: var(--accent-dim); color: #4ade80; border-color: rgba(34,197,94,0.4); }
    .pill.warn { background: rgba(245,158,11,0.15); color: #fbbf24; border-color: rgba(245,158,11,0.4); }
    input, select, button {
      font: inherit;
      border-radius: 8px;
      border: 1px solid var(--border);
      padding: 9px 12px;
      background: var(--surface-2);
      color: var(--text);
    }
    button { cursor: pointer; font-weight: 600; }
    button.primary { background: var(--accent); color: #052e16; border-color: var(--accent); }
    button.danger { background: rgba(239,68,68,0.15); color: #fca5a5; border-color: rgba(239,68,68,0.45); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .space-between { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .qr-box {
      background: #fff;
      padding: 12px;
      border-radius: 10px;
      display: inline-block;
      margin-top: 12px;
    }
    .group-item {
      border: 1px solid var(--border);
      background: var(--surface-2);
      border-radius: 10px;
      padding: 14px;
      margin-top: 12px;
    }
    .muted { color: var(--muted); font-size: 0.88rem; }
    .hidden { display: none; }
    code { background: #0d141d; padding: 2px 6px; border-radius: 5px; font-size: 0.86rem; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>WhatsApp Promo Guard</h1>
        <div class="sub">Link your own WhatsApp account, choose which groups to protect, and stay 100% in control.</div>
      </div>
      <div id="authHeader" class="row hidden">
        <span id="workspaceBadge" class="pill"></span>
        <button id="logoutViewBtn">Switch Account</button>
      </div>
    </header>

    <div class="card privacy-banner">
      <strong>Privacy &amp; Control Guarantee</strong>
      <div class="grid" style="margin-top:10px;">
        <div><span class="pill ok">1. No Normal Chat Storage</span><div class="muted" style="margin-top:4px;">Regular group messages are checked in RAM and immediately discarded.</div></div>
        <div><span class="pill ok">2. Opt-In Per Group</span><div class="muted" style="margin-top:4px;">All groups start OFF. Only groups you toggle ON are moderated.</div></div>
        <div><span class="pill ok">3. PII Redaction Before Gemini AI</span><div class="muted" style="margin-top:4px;">Strips phone numbers, emails, and @mentions before sending ambiguous messages to Gemini.</div></div>
        <div><span class="pill ok">4. 1-Click Wipe</span><div class="muted" style="margin-top:4px;">Disconnect your linked device and delete all stored rules/logs anytime.</div></div>
      </div>
    </div>

    <!-- Auth View -->
    <div id="authView" class="card">
      <h2 style="margin-top:0;">Create or Open Your Workspace</h2>
      <div class="grid">
        <div>
          <h3>New Customer</h3>
          <div class="row">
            <input id="newLabel" placeholder="Group / Business Name" style="flex:1;" />
            <button id="createBtn" class="primary">Create Workspace</button>
          </div>
          <div id="newTokenBox" class="muted hidden" style="margin-top:10px;">
            Save your access token (shown once): <code id="newTokenValue"></code>
          </div>
        </div>
        <div>
          <h3>Existing Customer</h3>
          <div class="row">
            <input id="tokenInput" type="password" placeholder="Paste your access token (pg_...)" style="flex:1;" />
            <button id="loginBtn">Open Dashboard</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Dashboard View -->
    <div id="dashView" class="hidden">
      <div class="card">
        <div class="space-between">
          <div>
            <h2 style="margin:0;">1. Link Your WhatsApp</h2>
            <div class="muted">Scan from <strong>WhatsApp &rarr; Linked Devices &rarr; Link a Device</strong>. No unknown number becomes admin.</div>
          </div>
          <div class="row">
            <span id="connStatus" class="pill">disconnected</span>
            <button id="connectBtn" class="primary">Generate QR / Connect</button>
            <button id="wipeBtn" class="danger">Disconnect &amp; Wipe Data</button>
          </div>
        </div>
        <div id="qrWrap" class="hidden">
          <div class="qr-box"><img id="qrImg" alt="WhatsApp QR Code" /></div>
          <div class="muted" style="margin-top:6px;">Waiting for scan...</div>
        </div>
      </div>

      <div class="card">
        <div class="space-between">
          <div>
            <h2 style="margin:0;">2. Privacy Settings</h2>
            <div class="muted">Control whether blocked spam snippets are saved in your moderation log.</div>
          </div>
          <label class="row" style="cursor:pointer;">
            <input type="checkbox" id="storePreviewsToggle" />
            <span>Save blocked message previews in logs</span>
          </label>
        </div>
      </div>

      <div class="card">
        <div class="space-between">
          <div>
            <h2 style="margin:0;">3. Your WhatsApp Groups</h2>
            <div class="muted">Protection is OFF by default. Enable only the groups you want to guard.</div>
          </div>
          <button id="refreshGroupsBtn">Refresh Groups</button>
        </div>
        <div id="groupsList" style="margin-top:10px;"></div>
      </div>
    </div>
  </div>

  <script>
    const state = {
      token: localStorage.getItem('pg_token') || '',
      pollTimer: null,
    };

    const $ = (id) => document.getElementById(id);

    async function api(path, options = {}) {
      const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
      if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
      const res = await fetch(path, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Request failed');
      return data;
    }

    function showAuth() {
      clearInterval(state.pollTimer);
      $('authView').classList.remove('hidden');
      $('dashView').classList.add('hidden');
      $('authHeader').classList.add('hidden');
    }

    async function loadDashboard() {
      try {
        const me = await api('/api/me');
        $('authView').classList.add('hidden');
        $('dashView').classList.remove('hidden');
        $('authHeader').classList.remove('hidden');
        $('workspaceBadge').textContent = me.tenant.label + ' (' + me.tenant.tenantId + ')';
        $('storePreviewsToggle').checked = Boolean(me.tenant.storePreviews);
        renderSession(me.session);
        if (me.session.status === 'connected') {
          await loadGroups();
        } else {
          $('groupsList').innerHTML = '<div class="muted">Link your WhatsApp above to load your groups.</div>';
        }
      } catch (err) {
        alert(err.message);
        state.token = '';
        localStorage.removeItem('pg_token');
        showAuth();
      }
    }

    function renderSession(session) {
      const pill = $('connStatus');
      pill.textContent = session.status + (session.phoneNumber ? ' (+' + session.phoneNumber + ')' : '');
      pill.className = 'pill ' + (session.status === 'connected' ? 'ok' : 'warn');

      if (session.status === 'qr' && session.qrDataUrl) {
        $('qrWrap').classList.remove('hidden');
        $('qrImg').src = session.qrDataUrl;
      } else {
        $('qrWrap').classList.add('hidden');
      }

      if (session.status === 'connecting' || session.status === 'qr') {
        if (!state.pollTimer) {
          state.pollTimer = setInterval(async () => {
            const me = await api('/api/me');
            renderSession(me.session);
            if (me.session.status === 'connected') {
              clearInterval(state.pollTimer);
              state.pollTimer = null;
              await loadGroups();
            }
          }, 2000);
        }
      } else if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
      }
    }

    async function loadGroups() {
      const data = await api('/api/groups');
      const list = $('groupsList');
      if (!data.groups.length) {
        list.innerHTML = '<div class="muted">No groups found yet.</div>';
        return;
      }
      list.innerHTML = '';
      for (const g of data.groups) {
        const el = document.createElement('div');
        el.className = 'group-item';
        el.innerHTML = \`
          <div class="space-between">
            <div>
              <strong>\${escapeHtml(g.subject)}</strong>
              <span class="pill \${g.isOwnerAdmin ? 'ok' : 'warn'}">\${g.isOwnerAdmin ? 'You are Admin' : 'Not Admin (cannot delete)'}</span>
              <div class="muted">\${g.participantCount} members &bull; Blocked: <strong>\${g.stats.totalBlocked}</strong> (Rules: \${g.stats.byRules}, AI: \${g.stats.byAi})</div>
            </div>
            <div class="row">
              <label class="row"><input type="checkbox" class="g-enabled" \${g.settings.enabled ? 'checked' : ''}> Guard ON</label>
              <label class="row"><input type="checkbox" class="g-ai" \${g.settings.aiEnabled ? 'checked' : ''}> AI ON</label>
              <select class="g-strikes">
                <option value="0" \${g.settings.maxStrikes === 0 ? 'selected' : ''}>No Kick</option>
                <option value="2" \${g.settings.maxStrikes === 2 ? 'selected' : ''}>2 Strikes</option>
                <option value="3" \${g.settings.maxStrikes === 3 ? 'selected' : ''}>3 Strikes</option>
                <option value="5" \${g.settings.maxStrikes === 5 ? 'selected' : ''}>5 Strikes</option>
              </select>
            </div>
          </div>
        \`;
        const jid = encodeURIComponent(g.groupJid);
        el.querySelector('.g-enabled').addEventListener('change', (e) =>
          api('/api/groups/' + jid, { method: 'PATCH', body: JSON.stringify({ enabled: e.target.checked }) })
        );
        el.querySelector('.g-ai').addEventListener('change', (e) =>
          api('/api/groups/' + jid, { method: 'PATCH', body: JSON.stringify({ aiEnabled: e.target.checked }) })
        );
        el.querySelector('.g-strikes').addEventListener('change', (e) =>
          api('/api/groups/' + jid, { method: 'PATCH', body: JSON.stringify({ maxStrikes: Number(e.target.value) }) })
        );
        list.appendChild(el);
      }
    }

    function escapeHtml(str) {
      return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    $('createBtn').addEventListener('click', async () => {
      try {
        const res = await api('/api/tenants', {
          method: 'POST',
          body: JSON.stringify({ label: $('newLabel').value || 'My Workspace' }),
        });
        state.token = res.accessToken;
        localStorage.setItem('pg_token', state.token);
        $('newTokenValue').textContent = res.accessToken;
        $('newTokenBox').classList.remove('hidden');
        await loadDashboard();
      } catch (err) {
        alert(err.message);
      }
    });

    $('loginBtn').addEventListener('click', async () => {
      state.token = $('tokenInput').value.trim();
      localStorage.setItem('pg_token', state.token);
      await loadDashboard();
    });

    $('logoutViewBtn').addEventListener('click', () => {
      state.token = '';
      localStorage.removeItem('pg_token');
      showAuth();
    });

    $('connectBtn').addEventListener('click', async () => {
      const res = await api('/api/session/connect', { method: 'POST' });
      renderSession(res.session);
    });

    $('wipeBtn').addEventListener('click', async () => {
      if (!confirm('Disconnect WhatsApp and permanently delete all your group settings and logs?')) return;
      await api('/api/session/wipe', { method: 'POST' });
      await loadDashboard();
    });

    $('storePreviewsToggle').addEventListener('change', async (e) => {
      await api('/api/me/privacy', {
        method: 'PATCH',
        body: JSON.stringify({ storePreviews: e.target.checked }),
      });
    });

    $('refreshGroupsBtn').addEventListener('click', loadGroups);

    if (state.token) {
      loadDashboard();
    } else {
      showAuth();
    }
  </script>
</body>
</html>`;
