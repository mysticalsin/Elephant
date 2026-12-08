# Elephant LinkedIn Bridge (Chrome Extension)

Connects your Elephant + Rain workspace with your own LinkedIn session in this browser so you can
pair in one click, send human-approved invitations and direct messages, sync replies, and clip
active LinkedIn profiles into Elephant campaigns.

LinkedIn's User Agreement restricts automated access. Use this bridge only on your own account,
with human review and daily rate caps enabled in Elephant Outbound Studio.

## Install (Chrome Unpacked)

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `extensions/elephant-linkedin-bridge`.
4. Stay signed in to `https://www.linkedin.com` in the same Chrome profile.
5. Open Elephant Outbound Studio (`https://elephant.tony-walteur.workers.dev/gtm/outbound` or
   `http://localhost:5173/gtm/outbound`) and click **Pair Extension**.

## Files

- `manifest.json`: Chrome Manifest V3 configuration for `elephant.tony-walteur.workers.dev`,
  `localhost`, and `www.linkedin.com`.
- `background.js`: Service worker polling Elephant, executing allowlisted LinkedIn operations inside
  a local LinkedIn tab, and maintaining the toolbar badge.
- `allowlist.js`: Strict allowlist of LinkedIn Voyager endpoints the bridge is permitted to call.
- `queries.js`: Captures current LinkedIn messaging GraphQL query IDs passively.
- `elephant-page.js`: Origin-verified `window.postMessage` relay (`elephant-linkedin-page` /
  `elephant-linkedin-extension`) between the Elephant web app and the service worker.
- `linkedin-page.js`: Passive tab-title observer triggering fast inbox sync on new unread messages.
- `profile-page.js`: Active-tab LinkedIn profile reader for one-click profile clipping into Elephant.
- `popup.html`, `popup.css`, `popup.js`: Elephant Soul styled popup showing session checks, 24 h
  send meter, profile clipper, and bridge settings.
- `icons/`: Elephant geometric mark icons in Averse, Pousse, and Eclaircie.
