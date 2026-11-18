# Clarify: MCP Connections and Privacy Settings

**Feature**: `specs/003-mcp-connections`
**Date**: 2026-11-18
**Method**: Spec Kit v1.4.0 clarify. Tony is not in this session, so questions are recorded with the default the spec already uses. Implementation must follow the spec until a decision file replaces that default.

Coverage of the clarify taxonomy is in `analyze.md`. The questions below are the ones that would change the build.

## Q1. Where do connection tokens live?

**Why it matters**: Security, cost, and whether a new service is introduced.

| Option | What it is                                                 | Consequence                                                                                                             |
| ------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A      | One new Worker secret seals every token in D1 with AES-GCM | No new service. Matches share-link sealing. The Worker secret decrypts every connection token if it leaks. Recommended. |
| B      | Cloudflare Secrets Store, one secret per connection        | A Worker cannot create those secrets per request. Each one needs an API token and a binding change. Poor fit.           |
| C      | Azure Key Vault                                            | Matches the Azure-phase plan and Tony's suggestion. New infrastructure and spend. Not available to this Worker today.   |

**Default in the spec**: A, behind a credential port so C can replace the adapter later without a new table.

## Q2. Token or OAuth in the first build?

| Option | Consequence        |
| ------ | ------------------ |
| A      | Service token only | An administrator can add a server that accepts a bearer token, including Outline's API-key mode. Outlook cannot be finished. Recommended. |
| B      | OAuth only         | Needs a redirect, a client registration per server, and refresh. Blocks the first build on vendors that are not identified.               |
| C      | Both               | Two credential lifecycles before a single server is known to be reachable.                                                                |

**Default**: A. The auth method can be recorded as `token`. `oauth` is rejected until V2.

## Q3. How does the Worker reach a server?

| Option | Consequence                                                                                |
| ------ | ------------------------------------------------------------------------------------------ |
| A      | Remote HTTPS only (streamable HTTP and SSE), hosts on an admin allowlist that starts empty | Works on Workers. Fails closed. Recommended.      |
| B      | Also stdio / local processes                                                               | Workers cannot spawn them. Would need a new host. |
| C      | Allow any public https host                                                                | SSRF and data-exfiltration risk. Rejected.        |

**Default**: A. No example domain is pre-approved. Tony names hosts before a real test can succeed.

## Q4. Which example connections are real?

**Default**: None are seeded and none are called. The inventory table is the evidence. A host is added only when Tony supplies the origin and it is placed on the allowlist by an administrator. Outline as a product has an MCP endpoint; Amaris's origin is not in the repo. Vision itself is not an MCP server.

## Q5. Who is an administrator?

| Option | Consequence                    |
| ------ | ------------------------------ |
| A      | The existing `admin` role only | Matches the admin gate. Recommended for the MVP.                                                                    |
| B      | Admins plus named members      | Needs a grant that does not exist. Still possible later without moving the domain module, but it is not this build. |

**Default**: A.

## Q6. How is client-facing use prevented?

| Option | Consequence                                                                                     |
| ------ | ----------------------------------------------------------------------------------------------- |
| A      | The flag cannot be set, no public or member route reads connections, and no workflow calls them | Structural. Recommended.   |
| B      | A prompt tells the model not to reveal internal notes                                           | Not a guarantee. Rejected. |

**Default**: A.

## Q7. Does No, thanks erase watch history?

Tony's note says a Deny or a withdrawal stops future tracking and erases past watch history.

The tests say otherwise. Allow, then No, thanks, leaves the earlier event and stat stored (`apps/api/test/rooms.test.ts:994-1008`). The screening hides the figures (`packages/core/src/analytics.ts:63-72`). Deletion of the timeline is privacy erase or the retention job.

| Option | Consequence                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------- |
| A      | Settings describes the code: future events stop, stored events remain until retention or erase | No behaviour change. Matches "surface what exists". Recommended.                                                                                |
| B      | Change consent so a refusal deletes that viewer's events and totals                            | New behaviour in `recordConsent`. Breaks the test that expects the row to remain. Conflicts with keeping aggregate totals. Not a settings skin. |

**Default**: A. B is not in the MVP.

## Q8. Ninety days for questions, calculator entries, and champion briefs?

| Data                | What exists                                                                   |
| ------------------- | ----------------------------------------------------------------------------- |
| Buyer questions     | `share_questions`. Kept until a privacy erase. The notice says so.            |
| Calculator entries  | No such data.                                                                 |
| Champion-brief text | Not stored. A meeting brief is generated from questions when staff open them. |
| Ninety days         | Already used for read notifications only.                                     |

| Option | Consequence                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| A      | Show the current periods. Do not add controls for data that is not stored. Do not change question lifetime. Recommended. |
| B      | Delete questions 90 days after they were asked                                                                           | New retention job, and the privacy notice changes. Needs an explicit yes. |
| C      | Add settings for calculator and champion brief now                                                                       | Controls for nothing. Rejected.                                           |

**Default**: A.

## Q9. A cookie banner?

| Option | Consequence                                                                                               |
| ------ | --------------------------------------------------------------------------------------------------------- |
| A      | No banner. Cookies part explains the two session cookies and points at the screening choice. Recommended. |
| B      | Add a banner that gates the same analytics                                                                | A second consent. The constitution forbids a second writer. |

**Default**: A.

## Questions deliberately not asked

Retention range, audit shape, session cookies, and the admin 404 for members already have one behaviour. The spec reuses them. Cache, profiles, OAuth, and per-workflow routing are V2 by Tony's own priority list.
