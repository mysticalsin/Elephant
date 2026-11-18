# Changelog

## Unreleased

- A denial sets that viewer's last-seen time to the deny time, in the same batch as the erasure, so the earlier visit time is gone. A repeat denial does not move it.
- Administrators can add remote HTTPS MCP connections from Settings. Tokens are sealed in D1 with AES-GCM under the Worker secret `MCP_CREDENTIAL_KEY` and are never returned, logged, or put in a URL. The allowlist starts empty. Client-facing use stays off. A test uses a timeout and a capped response, and it refuses private, loopback, and link-local addresses. Development and end-to-end runs use a local fake and do not call a network.
- Privacy and security lists the two strictly necessary session cookies, video access, staff sign-in domains, email checks, retention, and consent records, and links to the audit log. There is no cookie banner. The privacy notice names the same cookies and says watch tracking waits for Allow. Domain locks and retention each keep the save path they already had.
