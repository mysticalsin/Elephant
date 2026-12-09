# Elephant LinkedIn Sync (Chrome Extension)

Connects your Elephant and Rain workspace with your own LinkedIn session in Chrome using a private
Connect Token so you can run Automatic Reach-Out sequences, send warm connection invites and direct
messages, sync conversations, and save LinkedIn profiles to Elephant CRM in one click.

Use Elephant LinkedIn Sync only on your own LinkedIn account with daily pacing limits enabled in
Elephant LinkedIn & Outreach.

## 30-Second Setup

1. Open `chrome://extensions` in Google Chrome.
2. Turn **Developer mode** ON (top right corner).
3. Click **Load unpacked** and select this extension folder.
4. Keep `https://www.linkedin.com` signed in on the same Chrome profile.
5. Open Elephant LinkedIn & Outreach (`https://elephant.tony-walteur.workers.dev/gtm/outbound`),
   open the **Setup & Connect Token** tab, and click **Generate Connect Token**.
6. Click **Auto-Pair Now** (or paste the Connect Token into this extension popup under
   **Connection Settings & Connect Token**) and click **Sync LinkedIn Now**.

## Privacy & Security

- **Your LinkedIn cookies stay in Chrome**: Session cookies never leave your browser.
- **Hashed Connect Tokens**: Elephant stores only a one-way SHA-256 hash of your Connect Token and
  lets you revoke access in one click.
- **Strict request allowlist**: `allowlist.js` permits only approved LinkedIn messaging, profile,
  and connection invite paths.
- **Zero dynamic code execution**: No `eval` or remote scripts anywhere in the extension.
