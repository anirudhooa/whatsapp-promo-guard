# WhatsApp Promo Guard

A multi-tenant WhatsApp group anti-promotion service where group owners **link their own WhatsApp account via QR code** on a web dashboard — no unknown number ever gets admin access.

## Privacy & Control Built-In
- **No Normal Chat Storage:** Regular messages are checked in memory and discarded immediately.
- **Opt-In Per Group:** All groups default to **OFF** until the owner enables them in the web dashboard or runs `!promo on`.
- **PII Redacted Before AI:** Phone numbers, emails, and `@mentions` are stripped before ambiguous messages are sent to Gemini AI (`gemini-decision-1`).
- **Hidden Previews by Default:** Blocked message previews are not stored unless the owner enables them.
- **1-Click Disconnect & Wipe:** Logs out the linked WhatsApp device and deletes all session files, rules, and logs.

## Quick Start

```bash
cp .env.example .env
# Optional: add GEMINI_API_KEY in .env for AI fallback detection
npm install
npm run build
npm start
```

Open `http://localhost:3000` in your browser:
1. Create a workspace and save your access token (`pg_...`).
2. Click **Generate QR / Connect** and scan with **WhatsApp → Linked Devices → Link a Device**.
3. Toggle **Guard ON** for the specific groups you want to protect.

## Admin Commands (Inside WhatsApp Groups)

Group admins (and the linked account owner) can also configure settings directly in chat:
- `!promo on` / `!promo off` — Enable or disable protection in the group
- `!ai on` / `!ai off` — Toggle Gemini AI fallback for ambiguous messages
- `!strikes <0-10>` — Set strikes before auto-kick (`0` = delete + warn only)
- `!allow domain <host>` / `!allow word <phrase>` — Whitelist a domain or phrase
- `!block word <phrase>` — Block a custom phrase
- `!unrule <allow_domain|allow_keyword|block_keyword> <pattern>` — Remove a rule
- `!rules` — List active rules
- `!reset @user` — Reset a member's strike count
- `!stats` — View moderation stats
- `!help` — Show command list

## Easy Updating & Production Deployment

Uses TypeScript + Node's built-in `node:sqlite` (zero native C++ addons to recompile):

```bash
git pull
npm install
npm run build
pm2 restart promo-guard
```
