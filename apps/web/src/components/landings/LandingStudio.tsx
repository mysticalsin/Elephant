import { landingStudioSearch } from '@vision/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { CopyButton } from '@/components/share/CopyLink';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

interface ShareRow {
  id: string;
  expiresAt: number;
  revokedAt: number | null;
  downloadAllowed: boolean;
  watermarkEnabled: boolean;
  anonymized: boolean;
  recipients: string[];
  opens: number;
}

function defaultExpiry(): string {
  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function useStudioPage(slug: string) {
  const [film, setFilm] = useState('');
  const [anonymized, setAnonymized] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [expires, setExpires] = useState(defaultExpiry);
  const [password, setPassword] = useState('');
  const [downloadAllowed, setDownloadAllowed] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');

  const search = landingStudioSearch(film, anonymized);
  const rejected = film.trim() !== '' && !search.includes('film=');

  async function load() {
    try {
      const body = await api<{ shares: ShareRow[] }>(`/api/landing-pages/${slug}/shares`);
      setShares(body.shares);
    } catch {
      setShares([]);
    }
  }

  useEffect(() => {
    let live = true;
    void api<{ shares: ShareRow[] }>(`/api/landing-pages/${slug}/shares`).then(
      (body) => {
        if (live) setShares(body.shares);
      },
      () => {
        if (live) setShares([]);
      },
    );
    return () => {
      live = false;
    };
  }, [slug]);

  async function createShare(event: FormEvent) {
    event.preventDefault();
    setError('');
    const recipientEmails = recipients
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    try {
      const created = await api<{ url: string }>(`/api/landing-pages/${slug}/shares`, {
        method: 'POST',
        body: {
          recipientEmails,
          expiresAt: new Date(expires).getTime(),
          ...(password ? { password } : {}),
          downloadAllowed,
          watermarkEnabled,
          ...(rejected ? {} : { film }),
          anonymized,
        },
      });
      setLink(created.url);
      setPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the link');
    }
  }

  function showLink(id: string) {
    void api<{ url: string }>(`/api/landing-pages/shares/${id}/link`).then(
      (body) => setLink(body.url),
      () => setError('Could not show the link'),
    );
  }

  function revoke(id: string) {
    void api(`/api/landing-pages/shares/${id}/revoke`, { method: 'POST' }).then(
      () => load(),
      () => setError('Could not revoke the link'),
    );
  }

  return {
    film,
    setFilm,
    anonymized,
    setAnonymized,
    recipients,
    setRecipients,
    expires,
    setExpires,
    password,
    setPassword,
    downloadAllowed,
    setDownloadAllowed,
    watermarkEnabled,
    setWatermarkEnabled,
    shares,
    link,
    error,
    search,
    rejected,
    createShare,
    showLink,
    revoke,
  };
}

type StudioPage = ReturnType<typeof useStudioPage> & { slug: string; name: string };

function LandingPageCard({ page }: { page: StudioPage }) {
  const { slug, name, film, setFilm, anonymized, setAnonymized, search, rejected } = page;
  return (
    <li className="grid min-w-0 gap-4 rounded-3xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h4 className="text-lg font-medium text-heading">{name}</h4>
        <p className="text-sm text-muted-foreground">
          {anonymized ? 'Anonymized' : 'Not anonymized'}
        </p>
      </div>
      <div className="grid gap-2">
        <label className="text-sm font-medium text-heading" htmlFor={`film-${slug}`}>
          Chosen video
        </label>
        <input
          id={`film-${slug}`}
          className="h-12 w-full rounded-xl border border-input bg-card px-4 text-base"
          value={film}
          placeholder="https:// address or a Vision asset path"
          onChange={(event) => setFilm(event.target.value)}
        />
        {rejected ? <p className="text-sm text-danger">That film cannot be used.</p> : null}
        <p className="text-sm text-muted-foreground">
          Leave this empty and the local sample film stays on the page.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={anonymized}
          onChange={(event) => setAnonymized(event.target.checked)}
        />
        Anonymized
      </label>
      <div>
        <Link className="text-base font-medium text-heading underline" to={`/for/${slug}${search}`}>
          {`Open ${name}`}
        </Link>
        <p className="text-sm text-muted-foreground">
          Public. A visitor opens this with no sign-in.
        </p>
      </div>
    </li>
  );
}

function DocumentSendCard({ page }: { page: StudioPage }) {
  const linkField = useRef<HTMLInputElement>(null);
  const {
    slug,
    name,
    search,
    recipients,
    setRecipients,
    expires,
    setExpires,
    password,
    setPassword,
    downloadAllowed,
    setDownloadAllowed,
    watermarkEnabled,
    setWatermarkEnabled,
    shares,
    link,
    error,
    createShare,
    showLink,
    revoke,
  } = page;

  return (
    <li className="grid min-w-0 gap-4 rounded-3xl border border-border bg-card p-5">
      <h4 className="text-lg font-medium text-heading">{name}</h4>
      <ul className="grid gap-2">
        <li>
          <a
            className="text-base text-heading underline"
            href={`/api/landing-pages/${slug}/pptx${search}`}
          >
            PowerPoint
          </a>
        </li>
        <li>
          <a
            className="text-base text-heading underline"
            href={`/api/landing-pages/${slug}/docx${search}`}
          >
            Word proposal
          </a>
          <p className="text-sm text-muted-foreground">
            The PowerPoint and the Word proposal need a sign-in. The send is one copied link.
          </p>
        </li>
      </ul>
      <form className="grid gap-3" onSubmit={(event) => void createShare(event)}>
        <label className="grid gap-1 text-sm" htmlFor={`recipients-${slug}`}>
          Recipients
          <textarea
            id={`recipients-${slug}`}
            className="min-h-20 rounded-xl border border-input bg-card px-4 py-3 text-base"
            required
            value={recipients}
            onChange={(event) => setRecipients(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm" htmlFor={`expiry-${slug}`}>
          Expiry
          <input
            id={`expiry-${slug}`}
            className="h-12 rounded-xl border border-input bg-card px-4 text-base"
            type="datetime-local"
            required
            value={expires}
            onChange={(event) => setExpires(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm" htmlFor={`password-${slug}`}>
          Password
          <input
            id={`password-${slug}`}
            className="h-12 rounded-xl border border-input bg-card px-4 text-base"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={downloadAllowed}
            onChange={(event) => setDownloadAllowed(event.target.checked)}
          />
          Download
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={watermarkEnabled}
            onChange={(event) => setWatermarkEnabled(event.target.checked)}
          />
          Watermark
        </label>
        <Button type="submit">{`Create the ${name} link`}</Button>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </form>
      {link ? (
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm" htmlFor={`link-${slug}`}>
            Document link
            <input
              id={`link-${slug}`}
              ref={linkField}
              className="h-12 rounded-xl border border-input bg-card px-4 text-base"
              readOnly
              value={link}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          <CopyButton text={link} fallback={linkField} label={`Copy the ${name} link`} />
        </div>
      ) : null}
      {shares.length === 0 ? <p className="text-sm text-muted-foreground">No shares</p> : null}
      <ul className="grid gap-3">
        {shares.map((share) => (
          <li
            key={share.id}
            className="grid gap-1 rounded-2xl border border-border px-4 py-3 text-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{share.recipients.join(', ')}</span>
              <span>{share.opens} opens</span>
            </div>
            <p className="text-muted-foreground">
              {new Date(share.expiresAt).toLocaleString()}
              {share.downloadAllowed ? ' · Download' : ''}
              {share.watermarkEnabled ? ' · Watermark' : ''}
              {share.anonymized ? ' · Anonymized' : ''}
              {share.revokedAt ? ' · Revoked' : ''}
            </p>
            {share.revokedAt ? null : (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => showLink(share.id)}
                >
                  {`Show the ${name} link`}
                </Button>
                <Button type="button" variant="danger" size="sm" onClick={() => revoke(share.id)}>
                  Revoke
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Two parts on Bid Pipeline: public landing pages, and one copied link per document. */
export function LandingStudio() {
  const amaris = useStudioPage('amaris');
  const montu = useStudioPage('montu');
  const pages: StudioPage[] = [
    { slug: 'amaris', name: 'Amaris', ...amaris },
    { slug: 'montu', name: 'Montu', ...montu },
  ];

  return (
    <section className="grid min-w-0 gap-8" aria-labelledby="landing-studio">
      <h2 id="landing-studio" className="text-xl text-heading">
        Landing page studio
      </h2>
      <section className="grid min-w-0 gap-3" aria-labelledby="studio-landing-pages">
        <div>
          <h3 id="studio-landing-pages" className="text-lg text-heading">
            Landing pages
          </h3>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Amaris and Montu are public. A visitor opens a page with no sign-in.
          </p>
        </div>
        <ul className="grid min-w-0 gap-4">
          {pages.map((page) => (
            <LandingPageCard key={page.slug} page={page} />
          ))}
        </ul>
      </section>
      <section className="grid min-w-0 gap-3" aria-labelledby="studio-documents-send">
        <div>
          <h3 id="studio-documents-send" className="text-lg text-heading">
            Documents send
          </h3>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            One copied link for a document. Nothing is emailed. Download and watermark start off.
            The link uses the video and the anonymized flag from Landing pages.
          </p>
        </div>
        <ul className="grid min-w-0 gap-4">
          {pages.map((page) => (
            <DocumentSendCard key={page.slug} page={page} />
          ))}
        </ul>
      </section>
    </section>
  );
}
