import {
  BROWSER_STORE_RULE,
  BROWSER_STORES,
  BUYER_RETENTION_MS,
  cookieSentence,
  noticeCookies,
  type NoticeAuthProvider,
} from '@vision/core';
import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { mailtoAddress } from '@/lib/format';

const DAY_MS = 24 * 60 * 60 * 1000;

function keptFor(months: number | null): string {
  if (months === null) return 'the retention period';
  return `${months} ${months === 1 ? 'month' : 'months'}`;
}

/** Questions, calculator numbers, and brief text. The same clock the purge uses. */
function buyerKeptFor(): string {
  const days = Math.round(BUYER_RETENTION_MS / DAY_MS);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The one-paragraph version shown where the viewer gives their email address (spec §11). */
export function PrivacyNoticeShort({
  sender,
  fullHref,
  retentionMonths = null,
}: {
  sender: string;
  fullHref: string;
  retentionMonths?: number | null;
}) {
  return (
    <p className="flex items-start gap-3 text-xs leading-relaxed text-muted-foreground">
      <Lock className="mt-0.5 size-4 shrink-0 text-link" aria-hidden="true" />
      <span>
        We keep your email address, and what you watch is kept only after you allow it (when you
        open and play a video, and for how long), so {sender} knows the videos were seen, whether
        you were invited or opened a forwarded link (the sender is told about forwarded links), and
        a shortened IP address to protect access. We keep this for {keptFor(retentionMonths)}. Rain
        is responsible for your data.{' '}
        <a
          href={fullHref}
          target="_blank"
          rel="noopener noreferrer"
          className="text-white underline underline-offset-4 hover:text-yellow"
        >
          Read the full privacy notice
        </a>
        .
      </span>
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-xl font-medium text-white">{title}</h2>
      {children}
    </section>
  );
}

const body = 'text-base leading-relaxed text-white/80';

/** The full notice: what is collected, why, for how long, who is responsible, how to reach them. */
export function PrivacyNoticeFull({
  contact,
  retentionMonths = null,
  authProvider = 'otp',
}: {
  contact: string | null;
  retentionMonths?: number | null;
  authProvider?: NoticeAuthProvider;
}) {
  const cookies = noticeCookies(authProvider);
  return (
    <div className="grid gap-8">
      <Section title="Who is responsible">
        <p className={body}>
          Rain is the controller of the personal data described here. Elephant is the secure video
          library and customer workspace platform Rain uses to share videos, manage business
          relationships, schedule meetings, collect e-signatures, and coordinate outreach with
          customers.
        </p>
      </Section>
      <Section title="What we collect">
        <ul className={`${body} grid list-disc gap-1.5 pl-5`}>
          <li>The email address you use to open the screening.</li>
          <li>
            Your viewing activity: when you open the screening, which videos you play, how long you
            watch, and how far you get.
          </li>
          <li>
            Viewing activity is recorded only after you allow it in the screening. If you withdraw
            that permission, we erase the viewing activity already stored for you on that screening,
            the numbers you entered, the mark that you opened the room, and any champion-brief text,
            and we replace your last visit time with the time you said no. Your choice (allow or no)
            is kept as a record. We also record that the erasure happened: a one-way hash of the
            viewer id, how many viewing rows were removed, and the time, without your email address
            or the viewer id. You can withdraw that permission at any time.
          </li>
          <li>
            Questions you ask in the screening and the answers you receive. Only you, the people who
            shared the screening and the Rain staff who run Elephant see them.
          </li>
          <li>A shortened IP address (its last part is removed), for security.</li>
          <li>
            Your last visit time, kept with the access and sign-in data. It updates on each sign-in
            and, if you allow tracking, while you watch.
          </li>
          <li>
            Whether you were invited directly or opened a link that was forwarded to you. If you
            opened a forwarded link, the person who shared it is told.
          </li>
          <li>
            When a separate sign-in provider sends the code, our sign-in provider also sees your
            email address, your full IP address and your user agent (the details your browser sends
            about itself), and keeps a log of the attempt. The link you opened is part of that step,
            so it appears in the log too. Otherwise Elephant sends the code itself.
          </li>
          <li>{cookies.map((cookie) => cookieSentence(cookie)).join(' ')}</li>
        </ul>
      </Section>
      <Section title="Workspace and CRM records">
        <p className={body}>
          Across Elephant workspaces, Rain staff store business contacts, companies, deal notes,
          pipeline stages, tasks, collaborative docs, internal messages, and submissions sent
          through public Elephant landing page forms (such as your name, work email address,
          company, and inquiry message).
        </p>
      </Section>
      <Section title="LinkedIn Sync Chrome Extension">
        <p className={body}>
          When a workspace member connects the LinkedIn Sync Chrome Extension, LinkedIn session
          cookies (
          <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-sm text-white">
            li_at
          </code>{' '}
          and{' '}
          <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-sm text-white">
            JSESSIONID
          </code>
          ) stay strictly inside the user&apos;s Chrome browser and are never transmitted to or
          stored on Elephant servers. Elephant stores only a one-way SHA-256 hash of the
          user&apos;s Connect Token (
          <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-sm text-white">
            elbr_
          </code>
          ), per-user synced conversation metadata and messages, and profile clips that the user
          explicitly saves.
        </p>
      </Section>
      <Section title="Elephant Sign (E-Signature)">
        <p className={body}>
          When you sign a document through Elephant Sign, we store your signer name, email address,
          signature mark (drawn, typed, or uploaded), completed field values, the document SHA-256
          digest, a shortened IP prefix, your browser user agent, your electronic consent record,
          and a timestamped legal audit certificate sealing the signed agreement.
        </p>
      </Section>
      <Section title="Public Booking">
        <p className={body}>
          When you book a meeting through an Elephant public booking link, we collect your attendee
          name, email address, timezone, selected time slot, optional meeting notes, and preferred
          video conferencing option so we can schedule the meeting and deliver calendar invitations.
        </p>
      </Section>
      <Section title="Cloud AI Synthesis and Quota Metering">
        <p className={body}>
          When staff use AI drafting, chat, or synthesis tools in Elephant, prompts and selected
          workspace context are sent to the configured AI provider. Elephant also records per-user
          daily AI call counts and spend quota counters to prevent abuse, enforce cost caps, and
          raise alerts before unexpected spend occurs.
        </p>
      </Section>
      <Section title="Why we collect it">
        <p className={body}>
          So the person who shared the screening can see that the videos were seen, and by whom, and
          so that we can protect access to the videos: codes sent to your email, limits on repeated
          attempts, and spotting misuse. Viewing activity is recorded on your permission, which you
          give or refuse in the screening; protecting access relies on our legitimate interest in
          sharing work securely with business contacts. If the sender switched the watermark on,
          your email address also appears faintly over the picture, so a leaked recording can be
          traced.
        </p>
      </Section>
      <Section title="Who sees it">
        <p className={body}>
          The person who shared the screening, and the Rain staff who run Elephant. Video files are
          stored in the European Union. A sign-in code is sent by Elephant, unless a separate
          sign-in provider is in use for that step. You can ask us for the agreements that cover
          people who process data for us. We do not sell your data or use it for advertising.
        </p>
      </Section>
      <Section title="How videos are prepared">
        <p className={body}>
          When a video is prepared for the library, its speech, its on-screen text and a few frames
          are sent to our AI provider. Elephant stores the transcript, summary and chapters with the
          video, and stores search embeddings of that text. Elephant does not set how long the
          provider keeps that material, or whether the provider uses it to train a model.
        </p>
      </Section>
      <Section title="How long we keep it">
        <p className={body}>
          Viewing activity is deleted after {keptFor(retentionMonths)}. Questions you ask, numbers
          you enter in the calculator, and champion-brief text are kept for {buyerKeptFor()} and
          then deleted fully. Sign-in codes are deleted after 24 hours. Our sign-in provider keeps
          its own sign-in log for as long as its own schedule says, which we do not control, and
          only when that provider sends the code; ask us if you want it erased. Your session ends
          when the screening does, or after 7 days.
        </p>
      </Section>
      <Section title="Backup, retention and erasure">
        <p className={body}>
          Workspace administrators can export verified SHA-256 workspace snapshots for backup and
          disaster recovery, dry-run checksum verification before restoring a snapshot, immediately
          revoke LinkedIn Connect Tokens, MCP API keys, or remote AI provider credentials, and
          execute GDPR erasure requests for CRM contacts or screening viewers. Erasure removes
          personal identifiers while retaining only minimal tamper-evident audit metadata needed to
          prove compliance.
        </p>
      </Section>
      <Section title="Cookies">
        <p className={body}>
          Strictly necessary cookies only. {cookies.map(cookieSentence).join(' ')} Watch tracking
          waits until you choose Allow. There are no tracking or advertising cookies, so there is no
          cookie banner.
        </p>
      </Section>
      <Section title="Saved in this browser">
        <p className={body}>{BROWSER_STORE_RULE}</p>
        <ul className={`${body} grid list-disc gap-1.5 pl-5`}>
          {BROWSER_STORES.map((store) => (
            <li key={store.key}>
              {store.key}: {store.purpose}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Your rights and how to reach us">
        <p className={body}>
          You can ask to see, correct or erase your data, or object to how we use it, and you can
          complain to your data protection authority.{' '}
          {contact ? (
            <>
              Write to{' '}
              <a
                href={`mailto:${mailtoAddress(contact)}`}
                className="text-white underline underline-offset-4 hover:text-yellow"
              >
                {contact}
              </a>
              .
            </>
          ) : null}
        </p>
      </Section>
    </div>
  );
}
