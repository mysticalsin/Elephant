# Quickstart: proving the spec later

This run does not build the feature. When a later run does, the proof is the following. Do it on a branch from this spec. Do not deploy. Do not point the transport at a real server.

## Automated

1. Write the tests named in `tasks.md` for one story.
2. Run that test file and confirm it fails for the missing behaviour.
3. Implement only that story.
4. Run the file again and confirm it passes.
5. After the last story: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`.

The connection tests must use the fake transport. A grep of the test run's configuration should show no external MCP origin.

## Consent regression

Run `apps/api/test/rooms.test.ts` and confirm "Allow then Decline" still expects one stored event and one stat. If that assertion changes, the spec was not followed.

## What a person can click, later

Use synthetic data only.

1. Sign in as an administrator. Open Integrations → MCP Connections. The page says there are no connections.
2. Add `https://mcp.example.test` to the allowlist. It will not resolve. That is fine: do not test it against the network. Confirm a non-https origin is rejected.
3. Add a connection with the fake transport enabled in the e2e environment. Status is Not connected. The token is not on screen.
4. Run Test. The fake returns two tools. Status becomes Connected. The result shows milliseconds and "Title: not returned".
5. Disable. Status is Disabled. Enable. Status is Not connected.
6. Open Privacy and security. Cookies says there is no banner, and that No, thanks does not delete stored watch records.
7. Set retention to 12. Open a screening privacy notice. It says 12 months.
8. Open consent records. A fixture refusal is listed. There is no delete control.
9. Sign in as a member. Both new addresses 404, and the network tab shows no connection payload.

## Not part of the proof

- A successful call to Outline, Metis, Outlook, or any host Tony has not put on the allowlist.
- A cookie banner.
- A 90-day question purge.
- A client-facing page that reads a connection.
