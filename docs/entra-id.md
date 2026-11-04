# Microsoft Entra ID sign-in

**Status: designed, not implemented.** Today staff sign in with an email one-time code. No OIDC code exists in the repository. This page is the design and the checklist for Mantu IT, so the app can be registered now and switched on later without changing any data.

## Why it fits

Sign-in is a boundary, not a feature woven through the app. Everything after sign-in works from a `users` row and a session (`startSession` in `apps/api/src/middleware/session.ts`). An OIDC adapter only has to answer one question: which verified email address just signed in? Then it calls the same `findOrCreateUser` and `startSession` the code flow uses. Roles, allowed domains, audit and disabled accounts stay as they are.

Users are matched by email. A person who signed in by email code yesterday and by Microsoft tomorrow is the same `users` row, with the same role and history.

## What IT must register

Create one app registration in the Mantu Entra tenant.

| Setting | Value |
|---|---|
| Name | Vision |
| Supported account types | **Single tenant** (Mantu only) |
| Platform | Web |
| Redirect URI | `${APP_ORIGIN}/api/auth/oidc/callback`, for example `https://vision.mantu.com/api/auth/oidc/callback` |
| Front-channel logout | Not needed |
| Implicit grant and hybrid flows | **Off**. Vision uses the authorisation code flow with PKCE. |
| Client credential | One client secret (note the expiry date and diarise the rotation) or, better, a certificate |
| API permissions (delegated, Microsoft Graph) | `openid`, `profile`, `email`. No admin consent is needed for these. |
| Assignment | Optional: "Assignment required" plus the Mantu staff group, to limit who can reach the app |

Register one redirect URI per environment. Use the exact origin: scheme, host, path. A mismatch is the most common failure.

Optional ID token claims (Token configuration > Add optional claim > ID):

| Claim | Why |
|---|---|
| `email` | The address Vision matches on |
| `preferred_username` | Fallback when `email` is empty |
| `given_name`, `family_name` | Display name, if `name` is missing |

Always present in v2 ID tokens: `oid` (the user's object id in the tenant), `tid`, `sub`, `name`.

IT hands back three values:

1. Directory (tenant) id
2. Application (client) id
3. The client secret value (not the secret id)

Send the secret through the Mantu password manager, never by email or chat.

## What Vision needs

New configuration (does not exist yet):

| Name | Kind | Value |
|---|---|---|
| `ENTRA_TENANT_ID` | var | Directory (tenant) id |
| `ENTRA_CLIENT_ID` | var | Application (client) id |
| `ENTRA_CLIENT_SECRET` | secret, `wrangler secret put` | Client secret value |
| `AUTH_METHODS` | var | `otp`, `otp,entra` or `entra` |

New routes:

| Route | Does |
|---|---|
| `GET /api/auth/oidc/start` | Creates `state`, `nonce` and a PKCE verifier. Stores them in a short-lived sealed cookie or a short-lived row (10 minutes, single use). Redirects to `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize` with `response_type=code`, `scope=openid profile email`, `code_challenge_method=S256`, `response_mode=query`. |
| `GET /api/auth/oidc/callback` | Checks `state`. Exchanges the code at the tenant's `/oauth2/v2.0/token` endpoint with the verifier and the client secret. Validates the ID token. Finds or creates the user. Starts a session. Redirects to `/`. |

Both routes are browser navigations, so every failure is a redirect to `/sign-in?error=...`, as the admin link route does today. The CSRF header check does not apply to GET requests. The authorisation code arrives in the callback's query string, so keep it out of logs (log the route pattern, not the URL, as `onError` already does) and send `Referrer-Policy: no-referrer` on the callback response.

### ID token validation

All of these, or reject:

- Signature checked against the tenant's signing keys (`https://login.microsoftonline.com/{tenant}/discovery/v2.0/keys`), cached with a short lifetime and refreshed when an unknown `kid` appears. Use a maintained JOSE library that runs on Workers and Node (for example `jose`, MIT) rather than hand-rolling it.
- Algorithm is `RS256`. Never accept `none` or a key the token itself supplies.
- `iss` equals `https://login.microsoftonline.com/{tenant}/v2.0`, `tid` equals the configured tenant.
- `aud` equals the client id.
- `exp` and `nbf` valid, small clock tolerance.
- `nonce` equals the one stored for this attempt.

### Mapping to users

1. Take the email from `email`, else `preferred_username`. Lower-case it (`normalizeEmail`). Reject when neither is a well-formed address.
2. Apply the same gate as the code flow: the address must belong to an allowed domain, or be `BOOTSTRAP_ADMIN_EMAIL`.
3. Find the user by email. Create a `member` if none exists. The bootstrap address becomes `admin` on creation, as today.
4. Refuse a disabled account.
5. First Entra sign-in: store the `oid` on the user (new nullable column, new migration). Later sign-ins match on `oid` first, so a renamed mailbox or a recycled address cannot hand one person's account to another. If the stored `oid` differs from the token's, refuse and write an audit row.

Why `oid` and not only email: the `email` claim in Entra is not guaranteed to be verified or immutable. Inside a single-tenant app, with the tenant check above, the risk is small, but binding `oid` removes it.

### How admins and allowed domains interact

- Roles live in Vision (`users.role`), not in Entra groups. Admins are promoted in **Users**, exactly as now. No group-to-role mapping in this phase.
- **Allowed sign-in domains** (Settings) still decide who may create an account. Single tenant limits who can authenticate; allowed domains limit who may be a Vision user. A Mantu guest account on `amaris.com` signs in only if `amaris.com` is allowed.
- `BOOTSTRAP_ADMIN_EMAIL` keeps its lock-out protection. The admin sign-in link keeps working in every mode.
- Disabling a user in Vision ends their sessions on the next request (the user row is read every time). It does not disable them in Entra, and Entra changes do not reach Vision until the next sign-in. Offboarding steps: disable in Entra and in Vision.
- External viewers never use Entra. They keep the per-screening email code.

## Rollout plan

1. **Ask.** IT registers the app and returns the three values. Share this page with them.
2. **Build.** Implement the two routes, token validation, the `oid` column and migration, a "Sign in with Microsoft" button on `/sign-in` shown when `AUTH_METHODS` includes `entra`, unit tests for token validation (wrong issuer, audience, nonce, expired, wrong key) and an e2e run against a mock OIDC provider.
3. **Staging.** Set `AUTH_METHODS=otp,entra` on a non-production deployment. Test with two or three people, including a guest and a disabled user.
4. **Production, both methods.** Same setting. Announce. Email code stays as a fallback.
5. **Review.** After a few weeks and one rotation drill, decide whether to switch to `entra` only. Keep the admin link route regardless.
6. **Operate.** Diarise client secret expiry. A rotation is: create a second secret in Entra, `wrangler secret put ENTRA_CLIENT_SECRET`, deploy, delete the old secret.

## Azure note

On Azure, the same adapter runs unchanged on Node: only the redirect URI changes with the new origin. See [deploy-azure.md](deploy-azure.md).
