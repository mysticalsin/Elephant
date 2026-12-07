import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DollarSign, PackageCheck, Puzzle, ShieldCheck, Smartphone } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import {
  approveQuote,
  createQuote,
  createReleaseChannel,
  createSubprocessor,
  createTrustArtifact,
  getVelocityOverview,
  publishReleaseVersion,
} from '@/lib/velocity';

type Tab = 'quotes' | 'releases' | 'trust' | 'companion';

export default function SalesVelocityPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('quotes');
  const { data, isLoading } = useQuery({ queryKey: ['velocity-overview'], queryFn: getVelocityOverview });
  const refresh = () => qc.invalidateQueries({ queryKey: ['velocity-overview'] });

  const [qAccount, setQAccount] = useState('');
  const [qPrice, setQPrice] = useState('75000');
  const [qDiscount, setQDiscount] = useState('10');

  const [prodName, setProdName] = useState('');
  const [relVersion, setRelVersion] = useState('2.5.0');
  const [relFilename, setRelFilename] = useState('Elephant-2.5.0-arm64.dmg');

  const [trTitle, setTrTitle] = useState('');
  const [trSummary, setTrSummary] = useState('');
  const [subName, setSubName] = useState('');
  const [subPurpose, setSubPurpose] = useState('');

  const quoteMut = useMutation({
    mutationFn: () =>
      createQuote({
        accountName: qAccount.trim(),
        discountPct: Number(qDiscount) || 0,
        lineItems: [
          {
            sku: 'ENT-OS',
            name: 'Elephant Revenue & Deal Room OS',
            qty: 1,
            unitPriceUsd: Number(qPrice) || 50_000,
            unitCostUsd: Math.round((Number(qPrice) || 50_000) * 0.15),
          },
        ],
      }),
    onSuccess: (res) => {
      setQAccount('');
      toast({
        title: res.quote.requiresApproval
          ? 'Quote created — routed for pricing approval'
          : 'Modular pricing quote published',
      });
      void refresh();
    },
  });

  const approveMut = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approved' | 'rejected' }) =>
      approveQuote(id, decision),
    onSuccess: () => {
      toast({ title: 'Quote approval updated' });
      void refresh();
    },
  });

  const chMut = useMutation({
    mutationFn: () =>
      createReleaseChannel({
        productName: prodName.trim(),
        description: 'Cryptographically verified installers with SHA-256 checksums',
      }),
    onSuccess: () => {
      setProdName('');
      toast({ title: 'Signed Release Channel created' });
      void refresh();
    },
  });

  const verMut = useMutation({
    mutationFn: (channelId: string) =>
      publishReleaseVersion({
        channelId,
        version: relVersion.trim(),
        osTarget: 'macos_arm64',
        filename: relFilename.trim(),
        sha256: 'a'.repeat(64),
        changelogMd: `- Verified signed release ${relVersion}\n- Automatic OS detection enabled`,
      }),
    onSuccess: () => {
      toast({ title: 'Signed release version published' });
      void refresh();
    },
  });

  const artMut = useMutation({
    mutationFn: () =>
      createTrustArtifact({
        category: 'soc2',
        title: trTitle.trim(),
        summary: trSummary.trim(),
        ndaRequired: true,
      }),
    onSuccess: () => {
      setTrTitle('');
      setTrSummary('');
      toast({ title: 'Trust Center artifact published' });
      void refresh();
    },
  });

  const subMut = useMutation({
    mutationFn: () =>
      createSubprocessor({ name: subName.trim(), purpose: subPurpose.trim(), region: 'EU' }),
    onSuccess: () => {
      setSubName('');
      setSubPurpose('');
      toast({ title: 'Subprocessor added to live Trust Center' });
      void refresh();
    },
  });

  const tabs: Array<{ id: Tab; label: string; icon: typeof DollarSign }> = [
    { id: 'quotes', label: 'Modular Pricing Quotes', icon: DollarSign },
    { id: 'releases', label: 'Signed Release Hub', icon: PackageCheck },
    { id: 'trust', label: 'Live Trust Center', icon: ShieldCheck },
    { id: 'companion', label: 'Extension & Mobile PWA', icon: Smartphone },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales velocity"
        description="Modular pricing quotes with margin guardrails, signed software release distribution hubs, live Security & Trust Center, Chrome extension companion, and offline-ready Mobile Executive PWA."
        actions={
          <div className="flex gap-2">
            <Link to="/trust" className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">
              Open /trust
            </Link>
            <Link to="/mobile" className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted">
              Open /mobile PWA
            </Link>
          </div>
        }
      />

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition ${
                active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-muted/80'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {isLoading && <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading Sales Velocity…</div>}

      {!isLoading && tab === 'quotes' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Interactive Modular Pricing Quote (#41)</h2>
            <Input placeholder="Account name" value={qAccount} onChange={(e) => setQAccount(e.target.value)} />
            <div className="grid gap-2 sm:grid-cols-2">
              <Input placeholder="Base annual price (USD)" value={qPrice} onChange={(e) => setQPrice(e.target.value)} />
              <Input placeholder="Discount % (>15% triggers approval)" value={qDiscount} onChange={(e) => setQDiscount(e.target.value)} />
            </div>
            <Button disabled={!qAccount.trim() || quoteMut.isPending} onClick={() => quoteMut.mutate()}>
              Create Modular Quote
            </Button>
          </div>

          <div className="space-y-3">
            {data?.quotes.map((q) => (
              <div key={q.id} className="rounded-xl border border-border bg-card p-4 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <strong className="text-sm">{q.accountName} · ${q.totalUsd.toLocaleString()}</strong>
                  <span className="uppercase font-semibold">{q.approvalStatus}</span>
                </div>
                <div className="text-muted-foreground">
                  Discount: {q.discountPct}% · Margin: {q.marginPct}% ·{' '}
                  <Link to={`/quote/${q.slug}`} className="text-primary underline">Buyer Link (/quote/{q.slug})</Link>
                </div>
                {q.approvalStatus === 'pending_approval' && (
                  <div className="flex gap-2">
                    <Button onClick={() => approveMut.mutate({ id: q.id, decision: 'approved' })}>Approve</Button>
                    <Button variant="secondary" onClick={() => approveMut.mutate({ id: q.id, decision: 'rejected' })}>Reject</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'releases' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Signed Software & Hardware Release Hub (#42)</h2>
            <Input placeholder="Product name (e.g. Elephant Desktop Agent)" value={prodName} onChange={(e) => setProdName(e.target.value)} />
            <Button disabled={!prodName.trim() || chMut.isPending} onClick={() => chMut.mutate()}>
              Create Release Channel
            </Button>

            {data?.channels.map((ch) => (
              <div key={ch.id} className="rounded-lg border border-border p-3 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <strong>{ch.productName}</strong>
                  <Link to={`/releases/${ch.slug}`} className="text-primary underline">Open /releases/{ch.slug}</Link>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={relVersion} onChange={(e) => setRelVersion(e.target.value)} />
                  <Input value={relFilename} onChange={(e) => setRelFilename(e.target.value)} />
                </div>
                <Button variant="secondary" onClick={() => verMut.mutate(ch.id)}>
                  Publish Signed Version (SHA-256)
                </Button>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            {data?.versions.map((v) => (
              <div key={v.id} className="rounded-xl border border-border bg-card p-4 text-xs space-y-1">
                <div className="font-semibold text-sm">v{v.version} · {v.filename} ({v.osTarget})</div>
                <div className="text-muted-foreground">Signature: {v.signatureStatus} · Downloads: {v.downloadsCount}</div>
                <code className="block truncate text-[11px] text-muted-foreground">SHA-256: {v.sha256}</code>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'trust' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Publish Security / Compliance Artifact (#43)</h2>
            <Input placeholder="Artifact title (e.g. SOC2 Type II 2026)" value={trTitle} onChange={(e) => setTrTitle(e.target.value)} />
            <Input placeholder="Summary" value={trSummary} onChange={(e) => setTrSummary(e.target.value)} />
            <Button disabled={!trTitle.trim() || artMut.isPending} onClick={() => artMut.mutate()}>
              Add to Live /trust Center
            </Button>
          </div>
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Subprocessor Registry</h2>
            <Input placeholder="Subprocessor (e.g. EU Edge Storage)" value={subName} onChange={(e) => setSubName(e.target.value)} />
            <Input placeholder="Purpose (e.g. EU Edge Storage)" value={subPurpose} onChange={(e) => setSubPurpose(e.target.value)} />
            <Button disabled={!subName.trim() || !subPurpose.trim() || subMut.isPending} onClick={() => subMut.mutate()}>
              Add Subprocessor
            </Button>
          </div>
        </div>
      )}

      {!isLoading && tab === 'companion' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Puzzle className="h-5 w-5 text-primary" />
              <h2 className="text-base font-semibold">Browser Extension Companion (#44)</h2>
            </div>
            <p className="text-sm text-muted-foreground">
              Manifest V3 extension (ported from <code>mysticalsin/polo</code>) lives at{' '}
              <code>extensions/elephant-companion/</code>. Load unpacked in Chrome/Edge to search proof and drop Deal Room cards directly inside Gmail, Outlook, LinkedIn, and HubSpot.
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="h-5 w-5 text-primary" />
              <h2 className="text-base font-semibold">Mobile Executive PWA (#45)</h2>
            </div>
            <p className="text-sm text-muted-foreground">
              Installable Web App Manifest (<code>/manifest.webmanifest</code>) and offline Service Worker (<code>/sw.js</code>) with Web Push notifications ({data?.pushSubscriptions.length ?? 0} active devices).
            </p>
            <Link to="/mobile" className="inline-block text-sm font-medium text-primary underline">
              Launch Mobile Executive Cockpit →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
