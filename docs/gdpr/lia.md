# Legitimate interest assessment (LIA)

Template, filled in for Vision. Draft for DPO review: it records the builder's reasoning and is not a legal opinion. The controller's product owner owns the entry until the DPO signs it off.

| Field | Entry |
|---|---|
| Processing activity | Verifying and tracking external viewers of Mantu video screenings |
| Controller | Mantu Group |
| System | Vision |
| Assessment owner | the controller's product owner |
| DPO review | (name, date) |
| Version, date | 1.0, 2026-11-04 |
| Next review | 12 months, or when tracking changes |

## 1. Purpose test

*What is the interest, and is it legitimate?*

Mantu sends finished customer-facing videos (success stories, demos, offers) to business contacts. The sender needs to know that the people they invited saw the video, how much of it, and whether it was passed on. Mantu also needs to stop the videos reaching people who should not have them.

Specific interests:

1. **Business follow-up.** A sales or delivery lead knows whether to follow up, and with whom.
2. **Access control.** Email verification, limits on repeated attempts and an audit trail protect confidential material.
3. **Leak traceability.** An optional watermark with the viewer's email makes a leaked recording traceable.
4. **Security and misuse detection.** A shortened IP address supports rate limiting and investigation.

These are ordinary, lawful business interests. They are not marketing to the viewer and not profiling for advertising.

## 2. Necessity test

*Is the processing needed for that purpose? Is there a less intrusive way?*

| Data | Needed because | Less intrusive option considered |
|---|---|---|
| Email address | Verification and the sender's view of who watched | Anonymous links: rejected, because they give no access control and no traceability. |
| Open, play, watch time, furthest point, completion | The business follow-up purpose | Opens only: rejected, because it hides whether the video was actually watched. Per-second tracking: not done. A heartbeat every 10 s is enough. |
| Forwarded-to email (new viewer on a link) | The sender and Mantu must know who else saw the content | Block forwarding: rejected, because customers forward internally and the business wants that. |
| Shortened IP (IPv4 /24, IPv6 /48) | Rate limiting, misuse detection | Full IP: rejected. Truncation is enough for both uses. |
| Session cookie | Keeps the verified viewer signed in | None: it is strictly necessary. No tracking cookies exist. |
| Watermark (viewer email on screen) | Leak traceability | Switchable per screening. |

Nothing is shared outside Mantu and its processors. Nothing is used for advertising or sold.

## 3. Balancing test

*Do the individual's interests, rights and expectations override ours?*

**Nature of the data.** Work email addresses and viewing activity of business contacts. No special-category data is collected by Vision about viewers. Videos can show people (faces, names), which is covered by the video's own lawful basis and not by this assessment.

**Reasonable expectations.** A business contact who receives a secure screening link from Mantu, and who must give their email to open it, expects some record that they opened it. The notice is shown where they enter the email address and in the invitation. Forwarded recipients see the same notice before they verify.

**Impact.** Low. The data is used by the sender and by Mantu staff who run Vision. It does not feed decisions about the viewer's rights, pricing or employment.

**Vulnerable people.** Viewers are business contacts. Children are not an audience. A viewer who is not a business contact can object and have their data erased.

**Safeguards.**

- Notice at collection (short, plus full page).
- Retention limits: sign-in codes 24 hours, viewing events 24 months by default, audit log 24 months ([retention.md](retention.md)).
- Data stored in the EU. Edge processing under Cloudflare's DPA and SCCs ([processors.md](processors.md)).
- Access limited by role. Members see their own screenings only. Admins see all, and every admin action is audited.
- Truncated IP, hashed codes, no raw sign-in codes at rest.
- Right to object and to erase, served by an administrator ([dsar-procedure.md](dsar-procedure.md)).
- No tracking cookies and no cross-site tracking.
- Watermark switchable per screening.

**Limits to be honest about.** Tracking is reported by the viewer's own browser, so it is indicative and can be falsified. The numbers are not evidence about a person.

## 4. Outcome

On the facts above, legitimate interest is a reasonable basis for tracking and verifying viewers, provided the notice is shown, retention is enforced and objections are honoured. The DPO confirms or overrules.

Conditions attached to this conclusion:

1. The notice and the system match (see maintainer notes in [privacy-notice.md](privacy-notice.md)).
2. Viewer rows and recipient lists have a defined end of life ([retention.md](retention.md#not-purged-by-the-daily-job)).
3. Customer confidential videos are processed with Workers AI only after the Azure OpenAI EU switch ([processors.md](processors.md)).
4. Objections are acted on within one month.

## 5. Sign-off

| Role | Name | Date | Decision |
|---|---|---|---|
| Assessment owner | the controller's product owner | | |
| DPO | | | |

Review again if: tracking adds new data (location, device fingerprint), the audience changes (consumers, minors), a new processor appears, or an objection reveals a problem.
