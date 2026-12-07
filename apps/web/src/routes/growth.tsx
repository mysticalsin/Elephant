import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Handshake, Mail, QrCode, Rocket, Send, Star } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import {
  createAdvocate,
  createBookingLink,
  createEventBooth,
  createExecutiveBrief,
  createPartnerPortal,
  createSequence,
  getGrowthOverview,
} from '@/lib/growth';

type Tab = 'outbound' | 'partners' | 'advocates' | 'events' | 'booking' | 'briefs';

export default function GrowthLoopsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('outbound');
  const { data, isLoading } = useQuery({ queryKey: ['growth-overview'], queryFn: getGrowthOverview });
  const refresh = () => qc.invalidateQueries({ queryKey: ['growth-overview'] });

  const [seqName, setSeqName] = useState('');
  const [seqSignal, setSeqSignal] = useState('ABM microsite visit');
  const [seqProof, setSeqProof] = useState('84% faster invoice verification');
  const [seqUrl, setSeqUrl] = useState('https://elephant.example/room/demo');

  const [partnerName, setPartnerName] = useState('');
  const [partnerHeadline, setPartnerHeadline] = useState('');

  const [advName, setAdvName] = useState('');
  const [advEmail, setAdvEmail] = useState('');
  const [advCompany, setAdvCompany] = useState('');
  const [advIndustry, setAdvIndustry] = useState('Logistics');
  const [advQuote, setAdvQuote] = useState('');

  const [evName, setEvName] = useState('');
  const [evBooth, setEvBooth] = useState('B-12');
  const [evHeadline, setEvHeadline] = useState('Scan for Live Architecture & ROI Room');

  const [bkOwner, setBkOwner] = useState('');
  const [bkEmail, setBkEmail] = useState('');
  const [bkUrl, setBkUrl] = useState('https://cal.com/elephant-ae/30min');
  const [bkIndustry, setBkIndustry] = useState('Logistics');

  const [brAccount, setBrAccount] = useState('');
  const [brChamp, setBrChamp] = useState('');
  const [brBoss, setBrBoss] = useState('CFO');
  const [brSavings, setBrSavings] = useState('420000');

  const seqMut = useMutation({
    mutationFn: () =>
      createSequence({
        name: seqName.trim(),
        triggerSignal: seqSignal.trim(),
        accountName: 'Target Account',
        proofHeadline: seqProof.trim(),
        proofUrl: seqUrl.trim(),
      }),
    onSuccess: () => {
      setSeqName('');
      toast({ title: 'Proof-triggered outbound sequence created' });
      void refresh();
    },
  });

  const partnerMut = useMutation({
    mutationFn: () =>
      createPartnerPortal({ partnerName: partnerName.trim(), coBrandedHeadline: partnerHeadline.trim() }),
    onSuccess: () => {
      setPartnerName('');
      setPartnerHeadline('');
      toast({ title: 'Co-branded partner portal launched' });
      void refresh();
    },
  });

  const advMut = useMutation({
    mutationFn: () =>
      createAdvocate({
        name: advName.trim(),
        email: advEmail.trim(),
        company: advCompany.trim(),
        industry: advIndustry.trim(),
        quoteText: advQuote.trim(),
      }),
    onSuccess: () => {
      setAdvName('');
      setAdvEmail('');
      setAdvQuote('');
      toast({ title: 'Customer advocate added to Reference Exchange' });
      void refresh();
    },
  });

  const evMut = useMutation({
    mutationFn: () =>
      createEventBooth({ eventName: evName.trim(), boothCode: evBooth.trim(), headline: evHeadline.trim() }),
    onSuccess: () => {
      setEvName('');
      toast({ title: 'Event QR Booth & follow-up page created' });
      void refresh();
    },
  });

  const bkMut = useMutation({
    mutationFn: () =>
      createBookingLink({
        ownerName: bkOwner.trim(),
        ownerEmail: bkEmail.trim(),
        provider: 'calcom',
        bookingUrl: bkUrl.trim(),
        industry: bkIndustry.trim(),
      }),
    onSuccess: () => {
      setBkOwner('');
      setBkEmail('');
      toast({ title: 'Smart booking link registered' });
      void refresh();
    },
  });

  const brMut = useMutation({
    mutationFn: () =>
      createExecutiveBrief({
        accountName: brAccount.trim(),
        championName: brChamp.trim(),
        bossTitle: brBoss.trim(),
        roiAnnualSavingsUsd: Number(brSavings) || 0,
        paybackMonths: 2.5,
      }),
    onSuccess: () => {
      setBrAccount('');
      toast({ title: '"Forward to My Boss" Executive Brief generated' });
      void refresh();
    },
  });

  const tabs: Array<{ id: Tab; label: string; icon: typeof Rocket }> = [
    { id: 'outbound', label: 'Outbound & Viral /try', icon: Mail },
    { id: 'partners', label: 'Partner Portals', icon: Handshake },
    { id: 'advocates', label: 'Customer Advocacy', icon: Star },
    { id: 'events', label: 'Event QR Booths', icon: QrCode },
    { id: 'booking', label: 'Smart Booking', icon: Calendar },
    { id: 'briefs', label: 'Executive Briefs', icon: Send },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Growth loops"
        description="Proof-triggered outbound sequences, viral 60s /try sandbox, co-branded partner portals, reference advocacy exchange, conference QR booths, smart booking routing, and Forward-to-My-Boss executive briefs."
        actions={
          <Link
            to="/try"
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted"
          >
            <Rocket className="h-4 w-4 text-primary" />
            Open Viral /try Sandbox
          </Link>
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

      {isLoading && <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading Growth Loops…</div>}

      {!isLoading && tab === 'outbound' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Proof-Triggered Outbound Sequence (#34)</h2>
            <Input placeholder="Sequence name" value={seqName} onChange={(e) => setSeqName(e.target.value)} />
            <Input placeholder="Trigger signal (e.g. ABM visit, hiring VP Ops)" value={seqSignal} onChange={(e) => setSeqSignal(e.target.value)} />
            <Input placeholder="Verified proof headline" value={seqProof} onChange={(e) => setSeqProof(e.target.value)} />
            <Input placeholder="Deal Room or proof URL" value={seqUrl} onChange={(e) => setSeqUrl(e.target.value)} />
            <Button disabled={!seqName.trim() || seqMut.isPending} onClick={() => seqMut.mutate()}>
              Generate Sellbird-Compliant Sequence
            </Button>
            {data?.sequences.map((s) => (
              <div key={s.id} className="rounded-lg border border-border p-3 text-xs space-y-1">
                <div className="font-semibold">{s.name} ({s.stepsJson.length} steps · auto-pause enabled)</div>
                <div className="text-muted-foreground">Signal: {s.triggerSignal}</div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Viral PLG Sandbox Signups (/try) (#35)</h2>
            {!data?.sandboxes.length ? (
              <p className="text-sm text-muted-foreground">
                Every shared room & brief displays &ldquo;Powered by Elephant&rdquo; linking to <code>/try</code>. Prospects who clone a 60s sandbox room appear here.
              </p>
            ) : (
              data.sandboxes.map((sb) => (
                <div key={sb.id} className="rounded-lg border border-border p-3 text-xs flex justify-between">
                  <span><strong>{sb.companyName}</strong> ({sb.sourceUrl || 'instant'})</span>
                  <Link className="underline text-primary" to={`/try?slug=${sb.slug}`}>Preview ({sb.viewsCount} views)</Link>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {!isLoading && tab === 'partners' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Launch Co-Branded Partner Portal (#36)</h2>
            <Input placeholder="Partner name (e.g. Accenture, Deloitte)" value={partnerName} onChange={(e) => setPartnerName(e.target.value)} />
            <Input placeholder="Co-branded headline" value={partnerHeadline} onChange={(e) => setPartnerHeadline(e.target.value)} />
            <Button disabled={!partnerName.trim() || !partnerHeadline.trim() || partnerMut.isPending} onClick={() => partnerMut.mutate()}>
              Create Partner Portal
            </Button>
          </div>
          <div className="space-y-3">
            {data?.partnerPortals.map((p) => (
              <div key={p.id} className="rounded-xl border border-border bg-card p-4 text-sm flex items-center justify-between">
                <div>
                  <div className="font-semibold">{p.partnerName}</div>
                  <div className="text-xs text-muted-foreground">{p.coBrandedHeadline} · {p.dealsRegistered} deals registered</div>
                </div>
                <Link to={`/partner/${p.slug}`} className="text-xs font-medium text-primary underline">Open Portal</Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'advocates' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Add Reference Advocate (#37)</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <Input placeholder="Full name" value={advName} onChange={(e) => setAdvName(e.target.value)} />
              <Input placeholder="Email" value={advEmail} onChange={(e) => setAdvEmail(e.target.value)} />
              <Input placeholder="Company" value={advCompany} onChange={(e) => setAdvCompany(e.target.value)} />
              <Input placeholder="Industry" value={advIndustry} onChange={(e) => setAdvIndustry(e.target.value)} />
            </div>
            <Input placeholder="Verified customer quote" value={advQuote} onChange={(e) => setAdvQuote(e.target.value)} />
            <Button disabled={!advName.trim() || !advEmail.trim() || !advQuote.trim() || advMut.isPending} onClick={() => advMut.mutate()}>
              Register Advocate & 1-Click Approval Token
            </Button>
          </div>
          <div className="space-y-2">
            {data?.advocates.map((a) => (
              <div key={a.id} className="rounded-xl border border-border bg-card p-4 text-xs space-y-1">
                <div className="font-semibold text-sm">{a.name} · {a.company} ({a.industry})</div>
                <p className="italic text-muted-foreground">&ldquo;{a.quoteText}&rdquo;</p>
                <div>Quote status: <strong>{a.quoteStatus}</strong> · Reference calls: {a.callsCompleted}/{a.maxCallsPerQuarter} this quarter</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'events' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Conference & Webinar QR Booth (#38)</h2>
            <Input placeholder="Event name (e.g. KubeCon Paris)" value={evName} onChange={(e) => setEvName(e.target.value)} />
            <Input placeholder="Booth code (e.g. B-42)" value={evBooth} onChange={(e) => setEvBooth(e.target.value)} />
            <Input placeholder="Attendee landing headline" value={evHeadline} onChange={(e) => setEvHeadline(e.target.value)} />
            <Button disabled={!evName.trim() || evMut.isPending} onClick={() => evMut.mutate()}>
              Generate QR Booth Page
            </Button>
          </div>
          <div className="space-y-3">
            {data?.eventBooths.map((b) => (
              <div key={b.id} className="rounded-xl border border-border bg-card p-4 flex items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="text-sm font-semibold">{b.eventName} {b.boothCode ? `· Booth ${b.boothCode}` : ''}</div>
                  <div className="text-muted-foreground">{b.headline}</div>
                  <Link to={`/event/${b.slug}`} className="text-primary underline">Open Check-In Page (/event/{b.slug})</Link>
                </div>
                <div
                  className="h-20 w-20 shrink-0 rounded-lg border border-border bg-white p-1"
                  dangerouslySetInnerHTML={{ __html: b.qrSvg }}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'booking' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">Register AE Smart Booking Link (#39)</h2>
            <Input placeholder="AE / Owner Name" value={bkOwner} onChange={(e) => setBkOwner(e.target.value)} />
            <Input placeholder="Owner Email" value={bkEmail} onChange={(e) => setBkEmail(e.target.value)} />
            <Input placeholder="Cal.com / Calendly URL" value={bkUrl} onChange={(e) => setBkUrl(e.target.value)} />
            <Input placeholder="Target Industry Rule" value={bkIndustry} onChange={(e) => setBkIndustry(e.target.value)} />
            <Button disabled={!bkOwner.trim() || !bkEmail.trim() || bkMut.isPending} onClick={() => bkMut.mutate()}>
              Add Smart Booking Route
            </Button>
          </div>
          <div className="space-y-2">
            {data?.bookingLinks.map((l) => (
              <div key={l.id} className="rounded-xl border border-border bg-card p-4 text-xs flex justify-between">
                <div>
                  <div className="text-sm font-semibold">{l.ownerName} ({l.provider})</div>
                  <div className="text-muted-foreground">{l.bookingUrl} · Routed {l.bookingsCount}x</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isLoading && tab === 'briefs' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-base font-semibold">&ldquo;Forward to My Boss&rdquo; Executive Brief (#40)</h2>
            <Input placeholder="Account Name" value={brAccount} onChange={(e) => setBrAccount(e.target.value)} />
            <Input placeholder="Champion Name" value={brChamp} onChange={(e) => setBrChamp(e.target.value)} />
            <Input placeholder="Executive Title (e.g. CFO, SVP Ops)" value={brBoss} onChange={(e) => setBrBoss(e.target.value)} />
            <Input placeholder="Annual Savings (USD)" value={brSavings} onChange={(e) => setBrSavings(e.target.value)} />
            <Button disabled={!brAccount.trim() || brMut.isPending} onClick={() => brMut.mutate()}>
              Generate 60-Second Executive Brief
            </Button>
          </div>
          <div className="space-y-2">
            {data?.executiveBriefs.map((b) => (
              <div key={b.id} className="rounded-xl border border-border bg-card p-4 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <strong className="text-sm">{b.headline}</strong>
                  <Link to={`/brief/${b.token}`} className="text-primary underline">Open Brief ({b.viewsCount} views)</Link>
                </div>
                <div className="text-muted-foreground">{b.roiSummary}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
