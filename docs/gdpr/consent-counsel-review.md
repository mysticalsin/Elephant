# Viewer analytics consent: counsel review packet

> **For counsel review, not a compliance claim.** This page describes what the code does today so counsel can decide whether it is adequate and what must change. It does not say that Vision complies with the ePrivacy Directive, the GDPR or any national rule. Nothing in it has been sent to anyone outside the project.

Describes the code at commit `74fb10a` on branch `cursor/roadmap-room-slice-4f00` (not merged, not deployed). The code wins if this page disagrees with it: `packages/core/src/rooms.ts`, `apps/api/src/routes/public-share.ts`, `apps/api/src/routes/admin-settings.ts`, `apps/web/src/components/viewer/ConsentChoice.tsx`, `apps/web/src/components/viewer/PrivacyNotice.tsx`.

## 1. The two modes

An admin chooses one mode for every screening (Admin portal > Settings > Screening rooms > "Viewer watch analytics"). The setting is `viewerAnalyticsConsent`.

| Mode | Behaviour | When it applies |
|---|---|---|
| `not_required` ("Record as today") | Viewing activity is recorded for every verified viewer from the start. No prompt is shown and no receipt is kept. This is the behaviour of the live product today. | When the setting has never been saved. |
| `required` ("Ask viewers first") | The viewer is asked before any optional viewing activity is recorded. Watching and questions work whether they allow, refuse or never answer. | When an admin saves it. Also, by design, whenever the stored value is unreadable: an unknown stored value fails closed to `required`. |

Saved values are trimmed and lowercased. Anything other than the two modes is refused (HTTP 400): nothing is stored and nothing is audited. Every change is audited (`settings.rooms_update`, from/to; if a save rewrites a hand-edited stored value, that raw value is kept in the audit row as `stored`).

**Which mode is lawful, and on which basis, is the decision counsel is asked to make.** The product does not make it. The admin screen says so: "Which choice your organisation needs is a legal decision. Vision applies it; it does not make it."

## 2. Exact copy

### 2.1 Viewer choice (shown in the screening room, above the playlist, only in `required` mode and only until the viewer chooses)

Heading:

> Share how you watch?

Body (`{sender}` is the sender's display name):

> With your permission, {sender} sees which videos you opened and how far you watched. Saying no changes nothing else: you can still watch every video and ask questions.

Buttons. They carry equal visual weight (same "secondary" style and size, side by side) and neither is pre-selected:

> No, thanks
>
> Allow

Shown if saving the choice fails:

> Your choice was not saved. Nothing optional is recorded until it is.

### 2.2 Admin setting (Settings > Screening rooms)

> **Viewer watch analytics**
>
> **Record as today**: Opens, plays and watch time are recorded for every verified viewer, as the privacy notice describes.
>
> **Ask viewers first**: Viewers choose Allow or No, thanks. Nothing optional is recorded before they allow it; watching and questions work either way.
>
> Which choice your organisation needs is a legal decision. Vision applies it; it does not make it.

### 2.3 Privacy notice: short form (shown where the viewer enters their email address)

> We keep your email address and what you watch (when you open and play a video, and for how long) so {sender} knows the videos were seen, whether you were invited or opened a forwarded link (the sender is told about forwarded links), and a shortened IP address to protect access. We keep this for 24 months. Mantu Group is responsible for your data. Read the full privacy notice.

### 2.4 Privacy notice: full form, the passages that touch consent (`/s/{token}/privacy`)

Under "What we collect":

> If the sender's organisation asks for your permission first, viewing activity is recorded only after you allow it; your choice (allow or no) is kept as a record.

> Questions you ask in the screening and the answers you receive. Only you, the people who shared the screening and the Mantu staff who run Vision see them.

Under "Why we collect it":

> … Our lawful basis is legitimate interest in sharing work with business contacts and knowing whether it was watched. …

Under "How long we keep it":

> Viewing activity is deleted after 24 months. Questions and answers are kept with the screening until you ask us to delete them. Sign-in codes are deleted after 24 hours. Cloudflare keeps its own sign-in log for as long as its own schedule says, which we do not control; ask us if you want it erased. Your session ends when the screening does, or after 7 days.

Under "Cookies":

> Two cookies, both strictly necessary: ours keeps you signed in to the screening and Cloudflare's remembers that you completed the sign-in step. There are no tracking or advertising cookies, so there is no cookie banner.

The wording in this section has not been changed by this work; it is pending the owner's decision.

## 3. The receipt

- **Version:** `viewer-analytics-v1` (`CONSENT_POLICY_VERSION`). A choice must name the current version or it is refused (HTTP 400).
- **Stored in** `viewer_consents`, one row per choice, append-only:
  - `viewer_id`: the viewer of this one screening link;
  - `analytics`: true for Allow, false for No, thanks;
  - `policy_version`;
  - `decided_at`.
- **No fingerprint is kept.** The row holds no IP address, no user agent and no copy of the text that was shown. The version string is the only link to the wording.
- **The latest row wins.** A receipt for an older version counts as no choice, so the viewer is asked again when the version changes.
- **Scope.** A receipt is per viewer per screening link: the same person on another link is asked again.
- **Server-side check.** Every viewing event is checked against the latest receipt on the server; the browser's own state is not trusted. Under `required`, an event without an accepted current receipt gets the same 204 answer but is not stored.

## 4. What is stored, before and after each choice

"Essential" below means what the screening needs to work and to be protected, in either mode. Whether each item is strictly necessary in law is for counsel.

### 4.1 In either mode, before any choice (essential access)

| Data | Where | Why |
|---|---|---|
| Email address, its domain, invited/forwarded, first verified, last seen | `viewers` | Who may open the screening, and who opened it |
| Hashed session id, expiry | `viewer_sessions` (server); cookie `__Host-vision_viewer` (browser, HttpOnly, Secure, SameSite=Lax) | Keep the viewer signed in to this screening |
| `viewer.verify` event with shortened IP (network prefix), viewer id, screening id | `audit_log` | Security |
| One-time sign-in code (hashed) | `otp_challenges` | Email-code sign-in |
| Rate-limit counters (keys can contain the email address and network prefix) | `rate_limits` | Abuse protection |
| A notification to the sender when the link was forwarded | `notifications` (and an email to the sender when mail is configured) | The sender is told about forwards |
| When Cloudflare Access sign-in is used: Cloudflare's sign-in log (email, full IP, user agent, the link) and cookie `CF_Authorization` (30 minutes) | Cloudflare | Sign-in step run by Cloudflare |
| Questions the viewer chooses to ask, the answers, status | `share_questions` | The viewer's own request; works in either mode |
| How far each video got in this tab, for the playlist ticks | Browser `sessionStorage` key `vision.watched`, never sent to the server | Display only. **Written in both modes, before any choice.** Flagged for counsel in section 7. |

### 4.2 `not_required` mode (the default)

Everything in 4.1, plus viewing activity from the first open. No prompt is shown and no receipt is kept. Viewing activity is:

- `view_events`: each open, play, progress or end event, with its position and the time watched;
- `view_stats`: per-video totals of opens, plays, watch time, furthest point and completion;
- the `last_seen_at` timestamp on the viewer row.

### 4.3 `required` mode

| Moment | Viewing activity (`view_events`, `view_stats`) | Receipt (`viewer_consents`) | Browser |
|---|---|---|---|
| Before a choice | Nothing stored. The browser does not send events, and the server drops any it receives. | None | No optional calls are made; essential requests only |
| After **No, thanks** | Nothing stored | One row, `analytics = false` | The choice box disappears |
| After **Allow** | Stored from that moment on, as in 4.2. Nothing earlier is reconstructed. | One row, `analytics = true` | Events are sent |
| Receipt for an older policy version | Nothing stored (counted as no choice) | Old rows stay; a new row is added when they choose again | The choice box shows again |
| Saving the choice failed | Nothing stored | None | Error line shown; the choice box stays |

## 5. Data categories and retention

The retention job runs daily (see [retention.md](retention.md)). "Retention setting" means `retentionMonths`, default 24, range 1 to 60.

| Category | Tables / place | Retention today |
|---|---|---|
| Identity: email, domain, invited/forwarded | `viewers`, `share_recipients` | Anonymised (viewers) or deleted (invited addresses) when the screening ended more than the retention setting ago. A screening with no expiry that is never revoked is not purged. |
| Session | `viewer_sessions`, cookie | Until the screening ends or 7 days, whichever comes first |
| Viewing events (timeline) | `view_events` | Deleted after the retention setting (24 months) |
| Viewing totals | `view_stats` | Kept after the events are deleted. After the viewer is anonymised they carry no address. |
| Consent receipts | `viewer_consents` | **Not purged by the retention job.** Deleted by a privacy erase (and included in privacy export). After the viewer is anonymised, the receipt is linked only to the anonymised viewer id. |
| Questions and answers | `share_questions` | **Not purged by the retention job.** Kept with the screening until a privacy erase (also included in export). The full notice says so. |
| Security (shortened IP) | `audit_log` | Deleted after the retention setting (24 months) |
| Codes, rate limits | `otp_challenges`, `rate_limits` | 24 hours |
| Cloudflare Access sign-in log | Cloudflare | Cloudflare's own schedule, outside Vision's control |
| Watch ticks | Browser `sessionStorage` | Until the browser tab is closed |

## 6. Official sources

- Directive 2002/58/EC (ePrivacy Directive), Article 5(3), storage of and access to information in terminal equipment:
  - consolidated text: <https://eur-lex.europa.eu/eli/dir/2002/58/2009-12-19>
  - original text: <https://eur-lex.europa.eu/eli/dir/2002/58/oj/eng>
- Regulation (EU) 2016/679 (GDPR), Article 7, conditions for consent; see also Articles 4(11) and 6(1)(a) and Recitals 32, 42 and 43: <https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng>
- EDPB Guidelines 05/2020 on consent under Regulation 2016/679: <https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-052020-consent-under-regulation-2016679_en>
- EDPB Guidelines 03/2022 on deceptive design patterns in social media platform interfaces: <https://www.edpb.europa.eu/our-work-tools/our-documents/guidelines/guidelines-032022-deceptive-design-patterns-social-media_en>

Each link returned HTTP 200 on 9 November 2026. They are listed as starting points; which provisions apply, and how, is for counsel.

## 7. Questions for counsel

Facts from the code that may bear on the decision. They are listed, not resolved.

1. **Mode and lawful basis.**
   - The default `not_required` records viewing activity on the basis of legitimate interest, as the notice states.
   - The `required` mode asks for permission, but the notice still names legitimate interest as the basis.
   - Which mode applies, and whether the notice must change per mode?
2. **Withdrawal.**
   - The server accepts a new choice at any time; the latest receipt wins.
   - But there is **no viewer control to change or withdraw a choice** once made: the choice box shows only while there is no current choice.
   - GDPR Art. 7(3) asks that withdrawal be as easy as giving consent.
3. **What was shown.**
   - The receipt stores the version string, not the wording or the language shown.
   - Is a version-to-wording record kept elsewhere (this page, version control) sufficient?
4. **Browser storage before a choice.** `sessionStorage` `vision.watched` is written in both modes, before any choice. It is display-only (playlist ticks) and never sent to the server. Is it within the Art. 5(3) exemption for what is strictly necessary for a service the user asked for?
5. **The "no cookie banner" sentence.** The notice says there is no cookie banner because there are no tracking cookies. Under `required` there is a consent prompt; it is not cookie-based, because the receipt is stored server-side. Should that sentence change?
6. **Retention of receipts and questions.** Neither is purged by the daily job. Is "until erase" acceptable, or is a period needed? A period would need a job, which does not exist yet.
7. **Aggregates.** `view_stats` totals are kept after events are deleted and after the viewer is anonymised.
8. **Refusal is not zero.**
   - Under `required`, a refusing or undecided viewer has no viewing data.
   - Staff dashboards do not yet mark "no data because no consent" separately from "did not watch". This is a product gap on the roadmap.
9. **Fail-closed default.** An unreadable stored mode means `required`. A never-set mode means `not_required`, matching the live product today. Is `not_required` the right default for new deployments?
10. **Scope.** This page covers viewer watch analytics only. Marketing, contact permission and any other purpose are not built, and nothing here applies to them.
