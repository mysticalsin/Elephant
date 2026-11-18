# Changelog

## Unreleased

- A denial or a withdrawal also deletes that viewer's calculator entries, the mark that they opened the room, and their champion-brief text. Their questions stay until the 90-day purge. The problem-room count leaves out viewers who denied or withdrew, and it shows the day count, the date range, and an empty or error state. The notice says those records are deleted after 90 days.
- Migration 0006 also checks auth method and permission against the code enums.
- Deleting an MCP connection asks for confirmation before the connection and its sealed token are removed.
- Before Allow, a viewer page also ignores removeItem, clear, and a direct property write. Withdrawing on an ended screening clears the viewer storage keys.
- The sign-in provider's cookie is on the shared cookie list only when that provider sends the code. The built-in code path lists the two session cookies.
- The privacy notice no longer says the sign-in provider hosts the service. Video files are the only store it places in the European Union. Agreements are something you can ask for. It does not state a data processing agreement or standard contractual clauses.
- An ended screening has a Withdraw control. It uses the same erasure as a denial after the link has ended. A viewer whose domain lock now excludes them can still deny or withdraw. Allow, playback, and events stay closed.
- A viewer screening saves nothing in the browser until the viewer clicks Allow. No, thanks or a withdrawal removes those keys. The viewer session cookie stays. Staff pages are unchanged.
- The org-wide new-forwards count and the recent-forwards list leave out viewers who denied or withdrew, using the same check as the screening total. The denier's domain is not shown.
- A viewer who still holds their cookie can withdraw after the screening is revoked or has expired. That erases their watch history. Playback, events, and a later Allow stay closed.
- MCP connections and privacy open inside Settings. The old addresses open those tabs. They are not separate menu items.
- Consent records show the viewer, the time of the choice, and a next page.
- A connection card shows the server type, the tools from the last test, the allowed uses, and the times with the timezone. A successful test says "Connected securely" and shows the call, the sources, and where the answer came from. The connection can be edited.
- The cookie list is one shared list in the page, the API, and the written notice. The notice also lists what this browser saves. The short notice says what you watch is kept only after you allow it. Questions stay until you ask for deletion; the 90-day removal is a target and is not running.
- A server URL with userinfo, a query, or a fragment is rejected, including an empty `@`, `?`, or `#` that the URL parser would otherwise drop. Nothing is stored and the address is not written to the audit log.
- Removing an allowlisted host updates the connections on that host and deletes the host in one batch. A retry does not 404, and a connection is not left Connected. A concurrent disable stays disabled.
- Migration 0006 checks connection status and server type against the code enums. D1 has no down migration; the file header has the manual rollback SQL.
- An `MCP_CREDENTIAL_KEY` that matches `SHARE_LINK_KEY` or another secret after trimming, or as a base64 or percent-encoding of those bytes, is treated as missing. MCP routes answer 503 and the rest of the API stays up.
- The written privacy notice matches the page: three strictly necessary cookies, and our sign-in provider's cookie lasts as long as that provider is configured to keep it.
- Sign-in pages and the privacy notice say "our sign-in provider" instead of naming the host. The staff line is "We'll email you a 6-digit code to confirm it's you."
- The demo AI banner, the Demo badge, and the "Workers AI (demo)" label are gone. The privacy notice says speech, on-screen text and a few frames are sent to our AI provider when a video is prepared.
- An administrator can delete a connection. The sealed token goes with the row, test results are removed with it, and the audit entry does not contain the token.
- A denial erases that viewer's stored watch history, and Privacy and security says so.
- The privacy notice lists the last visit time with the access and sign-in data and says it updates on each sign-in and, if tracking is allowed, while you watch. A denial says we replace your last visit time with the time you said no.
- A denial sets that viewer's last-seen time to the deny time, in the same batch as the erasure, so the earlier visit time is gone. A repeat denial does not move it.
- Administrators can add remote HTTPS MCP connections from Settings. Tokens are sealed in D1 with AES-GCM under the Worker secret `MCP_CREDENTIAL_KEY` and are never returned, logged, or put in a URL. The allowlist starts empty. Client-facing use stays off. A test uses a timeout and a capped response. It rejects IP literals and the private, loopback, and link-local ranges by the text of the host, and it rejects well-known rebinding and metadata names (`nip.io`, `sslip.io`, `localtest.me`, `lvh.me`, `*.localhost`, `metadata.goog`, `metadata.google.internal`). Those checks are textual, and a host with an empty label is rejected too, including more than one trailing dot. Workers egress is the platform backstop. A missing, short, or share-link-equal `MCP_CREDENTIAL_KEY` leaves the rest of the API up and answers MCP routes with 503. Development and end-to-end runs use a local fake and do not call a network.
- Privacy and security lists the two strictly necessary session cookies, video access, staff sign-in domains, email checks, retention, and consent records, and links to the audit log. There is no cookie banner. The privacy notice uses the same cookie list as the page and says watch tracking waits for Allow. Questions stay until the person asks for deletion. The 90-day buyer-data purge is stated as a target and is not automated yet. Domain locks and retention each keep the save path they already had.
