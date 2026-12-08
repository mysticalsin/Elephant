# Elephant LinkedIn Bridge (Chrome MV3 Extension)

Connects your Elephant + Rain workspace with your own LinkedIn session in Chrome using long-lived
`elbr_` Bearer tokens so you can send approved invitations and direct messages, sync live threads,
handle automatic DM-to-Invite fallback, and clip active LinkedIn profiles into Elephant CRM in one
click.

LinkedIn's User Agreement restricts automated access. Use this bridge only on your own account,
with human review, daily safety caps, quiet hours, and the emergency kill-switch enabled in
Elephant Outbound Studio.

## Install (Chrome Unpacked)

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `extensions/elephant-linkedin-bridge`.
4. Stay signed in to `https://www.linkedin.com` in the same Chrome profile.
5. Open Elephant Outbound Studio (`https://elephant.tony-walteur.workers.dev/gtm/outbound` or
   `http://localhost:5173/gtm/outbound`), open the LinkedIn Bridge panel, and click
   **Generate Aria `elbr_` Token**.
6. Paste the `elbr_` token into the extension popup under **Bridge Settings** (or pair in one click
   when the extension is detected on the page).

## Bridge Endpoints (Outside `/api/*`)

All extension requests authenticate with `Authorization: Bearer elbr_...` and
`X-Elephant-Extension-Version` against strict `chrome-extension://` CORS endpoints:

- `POST ${baseUrl}/bridge/linkedin/poll`
- `POST ${baseUrl}/bridge/linkedin/result`
- `POST ${baseUrl}/bridge/linkedin/profile-read`
- `POST ${baseUrl}/bridge/linkedin/clip`

## Security Architecture

- **Zero cookie exfiltration**: Your `li_at` and `JSESSIONID` cookies never leave Chrome.
- **SHA-256 hashed tokens**: Elephant stores only the SHA-256 digest of your `elbr_` token and
  verifies it in constant time. Tokens can be revoked immediately from Outbound Studio.
- **Strict Voyager allowlist**: `allowlist.js` permits only approved LinkedIn Voyager paths.
- **Zero `eval`**: No dynamic code execution anywhere in the extension.
