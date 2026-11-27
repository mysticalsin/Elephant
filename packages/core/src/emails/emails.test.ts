import { describe, expect, it } from 'vitest';
import { forwardNoticeEmail } from './forward-notice.js';
import { formatUtcDate, PRIVACY_NOTE } from './layout.js';
import { shareEventEmail, type ShareEventKind } from './share-event.js';
import { shareInviteEmail } from './share-invite.js';
import { staffCodeEmail } from './staff-code.js';
import { viewerCodeEmail } from './viewer-code.js';

const appOrigin = 'https://vision.example.com';
const LOGO = `<img src="${appOrigin}/brand/logo-email.png" alt="Mantu" width="120">`;

const invite = {
  appOrigin,
  senderName: 'Ana Silva',
  videoCount: 3,
  message: 'Have a look.\nTalk soon.',
  link: `${appOrigin}/s/abc123_-XYZ`,
  expiresAt: Date.UTC(2026, 10, 30, 23, 59),
};

function allEmails() {
  return {
    staff: staffCodeEmail({ appOrigin, code: '042917' }),
    viewer: viewerCodeEmail({ appOrigin, code: '042917', title: 'Q3 demo' }),
    invite: shareInviteEmail(invite),
    forward: forwardNoticeEmail({
      appOrigin,
      viewerEmail: 'pat@client.com',
      title: 'Q3 demo',
    }),
    shareEvent: shareEventEmail({
      appOrigin,
      kind: 'shared',
      title: 'Northwind briefing',
      actorName: 'Ada Lovelace',
      videoCount: 2,
      at: Date.UTC(2026, 10, 24, 15),
      screeningUrl: `${appOrigin}/screenings/01ARZ3NDEKTSV4RRFFQ69G5FAV`,
    }),
  };
}

describe('shared layout', () => {
  it.each(Object.entries(allEmails()))('%s: branded, table-based, inline-styled', (_name, mail) => {
    const { html } = mail;
    expect(html).toContain(LOGO);
    expect(html).toMatch(/<table[^>]*role="presentation"/);
    expect(html).toContain('#2B0058'); // dark purple header band
    expect(html).toContain('#17121A'); // Mantu black text
    expect(html).toContain('#F4F1F6'); // light background
    expect(html).toContain("font-family:'Space Grotesk', Arial, sans-serif");
    expect(html).toContain('Sent by Vision · Mantu Group');
    expect(html).not.toMatch(/<style|<script|<link/i);
  });

  it.each(Object.entries(allEmails()))('%s: only remote image is the logo', (_name, { html }) => {
    const sources = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1]);
    expect(sources).toEqual([`${appOrigin}/brand/logo-email.png`]);
    expect(html).not.toMatch(/url\(/i);
  });

  it.each(Object.entries(allEmails()))(
    '%s: plain-text twin has no markup and the footer',
    (_name, mail) => {
      expect(mail.text).not.toMatch(/<[a-z/][^>]*>/i);
      expect(mail.text).not.toContain('&amp;');
      expect(mail.text).toContain('Sent by Vision · Mantu Group');
      expect(mail.text.length).toBeGreaterThan(40);
    },
  );

  it.each(Object.entries(allEmails()))(
    '%s: subject is a single plain line',
    (_name, { subject }) => {
      expect(subject).not.toMatch(/[\r\n]/);
      expect(subject.length).toBeGreaterThan(0);
    },
  );
});

describe('staffCodeEmail', () => {
  const mail = staffCodeEmail({ appOrigin, code: '042917' });

  it('has the exact subject and copy', () => {
    expect(mail.subject).toBe('Your Vision sign-in code');
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain('042917');
      expect(body).toContain('expires in 10 minutes');
      expect(body).toContain("If you didn't ask for this, ignore this email.");
    }
  });

  it('shows the code large', () => {
    expect(mail.html).toMatch(/font-size:\s*(3\d|4\d)px[^>]*>\s*042917\s*</);
  });
});

describe('viewerCodeEmail', () => {
  it('names the screening in subject and body', () => {
    const mail = viewerCodeEmail({ appOrigin, code: '123456', title: 'Q3 demo' });
    expect(mail.subject).toBe('Your code to watch Q3 demo');
    expect(mail.html).toContain('Q3 demo');
    expect(mail.text).toContain('Q3 demo');
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain('123456');
      expect(body).toContain('expires in 10 minutes');
      expect(body).toContain("If you didn't ask for this, ignore this email.");
    }
  });

  it.each([undefined, null, '', '   '])('falls back to "your screening" for title %j', (title) => {
    const mail = viewerCodeEmail({ appOrigin, code: '123456', title });
    expect(mail.subject).toBe('Your code to watch your screening');
  });

  it('escapes the title in HTML but not in the subject or text', () => {
    const mail = viewerCodeEmail({ appOrigin, code: '123456', title: '<b>R&D</b> "x"' });
    expect(mail.subject).toBe('Your code to watch <b>R&D</b> "x"');
    expect(mail.text).toContain('<b>R&D</b> "x"');
    expect(mail.html).not.toContain('<b>R&D</b>');
    expect(mail.html).toContain('&lt;b&gt;R&amp;D&lt;/b&gt; &quot;x&quot;');
  });

  it('cannot inject headers through the title', () => {
    const mail = viewerCodeEmail({ appOrigin, code: '123456', title: 'a\r\nBcc: evil@x.com' });
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
});

describe('shareInviteEmail', () => {
  const mail = shareInviteEmail(invite);

  it('builds the subject from sender and video count', () => {
    expect(mail.subject).toBe('Ana Silva shared 3 videos with you');
    expect(shareInviteEmail({ ...invite, videoCount: 1 }).subject).toBe(
      'Ana Silva shared 1 video with you',
    );
  });

  it('has a Watch now button pointing at the link', () => {
    expect(mail.html).toMatch(new RegExp(`<a href="${invite.link}"[^>]*>\\s*Watch now\\s*</a>`));
    expect(mail.html).toContain('#6600AE');
    expect(mail.text).toContain('Watch now');
    expect(mail.text).toContain(invite.link);
  });

  it('shows the personal message, preserving line breaks', () => {
    expect(mail.html).toContain('Have a look.<br>Talk soon.');
    expect(mail.text).toContain('Have a look.\nTalk soon.');
  });

  it('omits the message block when there is no message', () => {
    for (const message of [undefined, null, '', '  \n ']) {
      const bare = shareInviteEmail({ ...invite, message });
      expect(bare.html).not.toContain('Have a look');
      expect(bare.html).not.toMatch(/<blockquote|border-left/);
    }
  });

  it('states the expiry date in UTC, or no expiry', () => {
    expect(mail.html).toContain('Available until 30 November 2026 UTC');
    expect(mail.text).toContain('Available until 30 November 2026 UTC');
    const never = shareInviteEmail({ ...invite, expiresAt: null });
    expect(never.html).toContain('No expiry');
    expect(never.text).toContain('No expiry');
    expect(never.html).not.toContain('Available until');
  });

  it('tells the recipient they will verify their email', () => {
    expect(mail.html).toMatch(/verify your email/i);
    expect(mail.text).toMatch(/verify your email/i);
  });

  it('escapes HTML in the sender name and message', () => {
    const evil = shareInviteEmail({
      ...invite,
      senderName: '<script>alert(1)</script>',
      message: '<script>alert("m")</script> & <img src=x onerror=1>',
    });
    expect(evil.html).not.toContain('<script');
    expect(evil.html).not.toContain('<img src=x');
    expect(evil.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(evil.html).toContain(
      '&lt;script&gt;alert(&quot;m&quot;)&lt;/script&gt; &amp; &lt;img src=x onerror=1&gt;',
    );
    // Subject and text are plain text: the raw characters are expected there.
    expect(evil.subject).toBe('<script>alert(1)</script> shared 3 videos with you');
  });

  it('escapes the link inside the href attribute', () => {
    const tricky = shareInviteEmail({ ...invite, link: `${appOrigin}/s/a"b?x=1&y=2` });
    expect(tricky.html).toContain(`href="${appOrigin}/s/a&quot;b?x=1&amp;y=2"`);
    expect(tricky.html).not.toContain('a"b');
  });

  it('keeps a multi-line sender name out of the subject headers', () => {
    expect(shareInviteEmail({ ...invite, senderName: 'A\nBcc: x@y.z' }).subject).not.toMatch(
      /[\r\n]/,
    );
  });
});

describe('forwardNoticeEmail', () => {
  const mail = forwardNoticeEmail({ appOrigin, viewerEmail: 'Pat@Client.COM', title: "Q3 'demo'" });

  it('has the exact subject and sentence', () => {
    expect(mail.subject).toBe('Your screening was forwarded');
    expect(mail.text).toContain(
      "pat@client.com (client.com) verified and opened 'Q3 'demo'' via a forwarded link.",
    );
    expect(mail.html).toContain('pat@client.com (client.com) verified and opened');
  });

  it('escapes the viewer email and title', () => {
    const evil = forwardNoticeEmail({
      appOrigin,
      viewerEmail: '"<i>x</i>"@evil.com',
      title: '<script>1</script>',
    });
    expect(evil.html).not.toContain('<script');
    expect(evil.html).not.toContain('<i>');
    expect(evil.html).toContain('&lt;script&gt;1&lt;/script&gt;');
  });

  it('copes with a screening that has no title', () => {
    const untitled = forwardNoticeEmail({ appOrigin, viewerEmail: 'pat@client.com', title: null });
    expect(untitled.text).toContain('verified and opened your screening via a forwarded link.');
  });
});

describe('URL safety', () => {
  const badLinks = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' \tjavascript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '/s/abc123',
    '//evil.example.com/s/abc',
    's/abc123',
    '',
    'http://vision.example.com/s/abc',
  ];

  it.each(badLinks)('share invite rejects link %j', (link) => {
    expect(() => shareInviteEmail({ ...invite, link })).toThrow(/Email link must/);
  });

  it('never leaks the rejected value into the error', () => {
    expect(() => shareInviteEmail({ ...invite, link: 'javascript:alert(secret)' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('secret') }),
    );
  });

  it('accepts https links and http only for localhost', () => {
    for (const link of [
      'https://vision.example.com/s/abc',
      'http://localhost:8787/s/abc',
      'http://127.0.0.1:8787/s/abc',
      'http://[::1]:8787/s/abc',
    ]) {
      expect(shareInviteEmail({ ...invite, link }).html).toContain(`href="${link}"`);
    }
  });

  const badOrigins = [
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'http://vision.example.com',
    '/relative',
    '',
  ];
  const templates: [string, (appOrigin: string) => unknown][] = [
    ['staff code', (o) => staffCodeEmail({ appOrigin: o, code: '123456' })],
    ['viewer code', (o) => viewerCodeEmail({ appOrigin: o, code: '123456' })],
    ['share invite', (o) => shareInviteEmail({ ...invite, appOrigin: o })],
    ['forward notice', (o) => forwardNoticeEmail({ appOrigin: o, viewerEmail: 'a@b.com' })],
    [
      'share event',
      (o) =>
        shareEventEmail({
          appOrigin: o,
          kind: 'shared',
          title: 'Northwind briefing',
          actorName: 'Ada',
          videoCount: 1,
          at: Date.UTC(2026, 10, 24),
          screeningUrl: `${o}/screenings/01ARZ3NDEKTSV4RRFFQ69G5FAV`,
        }),
    ],
  ];
  it.each(badOrigins.flatMap((o) => templates.map((t) => [t[0], o, t[1]] as const)))(
    '%s rejects logo origin %j',
    (_name, origin, build) => {
      expect(() => build(origin)).toThrow(/Email app origin must/);
    },
  );

  it('allows a localhost http origin for the logo in local development', () => {
    const mail = staffCodeEmail({ appOrigin: 'http://localhost:8787', code: '123456' });
    expect(mail.html).toContain('<img src="http://localhost:8787/brand/logo-email.png"');
  });
});

describe('shareEventEmail', () => {
  const at = Date.UTC(2026, 10, 24, 15, 30);
  const screeningUrl = `${appOrigin}/screenings/01ARZ3NDEKTSV4RRFFQ69G5FAV`;
  const base = {
    appOrigin,
    title: 'Northwind briefing',
    actorName: 'Ada Lovelace',
    videoCount: 1,
    at,
    screeningUrl,
  };

  const subjects: Record<ShareEventKind, string> = {
    shared: 'A screening was shared',
    reshared: 'A screening was shared again',
    link_copied: 'A screening link was copied',
    revoked: 'A screening was revoked',
    expired: 'A screening expired',
  };

  it.each(Object.entries(subjects) as [ShareEventKind, string][])(
    '%s uses the fixed subject and names the screening',
    (kind, subject) => {
      const mail = shareEventEmail({ ...base, kind });
      expect(mail.subject).toBe(subject);
      expect(mail.html).toContain('Northwind briefing');
      expect(mail.text).toContain('Northwind briefing');
      expect(mail.html).toContain(screeningUrl);
      expect(mail.text).toContain(screeningUrl);
      expect(mail.html).toContain(PRIVACY_NOTE.operator);
      expect(mail.text).toContain(PRIVACY_NOTE.operator);
      expect(mail.html).not.toContain(PRIVACY_NOTE.internal);
      expect(mail.text).not.toContain('viewer');
    },
  );

  it('escapes a title and a name, and keeps them out of the subject', () => {
    const mail = shareEventEmail({
      ...base,
      kind: 'shared',
      title: '<script>alert(1)</script>',
      actorName: 'Ada\r\nBcc: evil@x.com',
    });
    expect(mail.subject).toBe('A screening was shared');
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain('<script');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(mail.html).toContain('Ada Bcc: evil@x.com');
    expect(mail.text).toContain('<script>alert(1)</script>');
    expect(mail.text).not.toMatch(/^Bcc:/m);
  });

  it('does not carry a public token, an invited address, or a viewer-email warning', () => {
    const token = 'publictokenvalue123456';
    const mail = shareEventEmail({ ...base, kind: 'link_copied' });
    for (const body of [mail.subject, mail.html, mail.text]) {
      expect(body).not.toContain(token);
      expect(body).not.toContain('/s/');
      expect(body).not.toContain('guest@example.test');
    }
  });

  it('says who acted, and uses a staff fallback when there is no name', () => {
    expect(shareEventEmail({ ...base, kind: 'revoked' }).text).toContain(
      "Ada Lovelace revoked 'Northwind briefing'",
    );
    expect(shareEventEmail({ ...base, kind: 'shared', actorName: '  ' }).text).toContain(
      'A member of staff shared',
    );
    expect(
      shareEventEmail({ ...base, kind: 'expired', actorName: null, videoCount: 2 }).text,
    ).toContain('expired');
    expect(
      shareEventEmail({ ...base, kind: 'expired', actorName: null, videoCount: 2 }).text,
    ).toContain('2 videos');
  });

  it('rejects a screening link that is not https (or localhost)', () => {
    expect(() =>
      shareEventEmail({ ...base, kind: 'shared', screeningUrl: 'javascript:alert(1)' }),
    ).toThrow(/Email link must/);
  });
});

describe('formatUtcDate', () => {
  it('formats as en-GB long date plus UTC, using the UTC calendar day', () => {
    expect(formatUtcDate(Date.UTC(2026, 0, 5, 12))).toBe('5 January 2026 UTC');
    expect(formatUtcDate(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe('31 December 2026 UTC');
    expect(formatUtcDate(Date.UTC(2026, 6, 1, 0, 0, 0))).toBe('1 July 2026 UTC');
  });
});
