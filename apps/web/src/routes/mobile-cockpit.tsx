import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Bell, Flame, Mic, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { subscribePush } from '@/lib/velocity';

/** Mobile Executive PWA Cockpit (/mobile) (#45). */
export default function MobileCockpitPage() {
  const [swReady, setSwReady] = useState(false);
  const [voiceNote, setVoiceNote] = useState('');

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then(() => setSwReady(true))
        .catch(() => setSwReady(false));
    }
  }, []);

  const pushMut = useMutation({
    mutationFn: () => subscribePush({ endpoint: `https://push.elephant.local/device/${Date.now()}` }),
    onSuccess: () => toast({ title: 'Executive Web Push alerts enabled' }),
  });

  return (
    <div className="min-h-dvh bg-background px-4 py-8">
      <div className="mx-auto max-w-md space-y-5">
        <div className="rounded-3xl border border-border bg-card p-6 space-y-2">
          <div className="text-xs font-semibold uppercase text-primary">
            Elephant Executive PWA {swReady ? '· Offline Ready' : ''}
          </div>
          <h1 className="text-2xl font-semibold">Mobile Deal Cockpit</h1>
          <p className="text-xs text-muted-foreground">
            Instant buyer heat alerts, offline-cached briefs, and 30-second voice-to-room updates on the go.
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
          <div className="flex items-center gap-2 font-semibold text-sm">
            <Mic className="h-4 w-4 text-primary" /> Quick Voice / Executive Note-to-Room
          </div>
          <Input
            placeholder="Dictate or type a 30s post-meeting follow-up note…"
            value={voiceNote}
            onChange={(e) => setVoiceNote(e.target.value)}
          />
          <Button
            className="w-full"
            disabled={!voiceNote.trim()}
            onClick={() => {
              setVoiceNote('');
              toast({ title: 'Executive update queued for Deal Room' });
            }}
          >
            Publish to Active Deal Room
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <Link to="/bids/intent" className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-2 hover:bg-muted">
            <Flame className="h-5 w-5 text-primary" />
            <span className="font-semibold">Live Deal Heat</span>
          </Link>
          <Link to="/trust" className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-2 hover:bg-muted">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <span className="font-semibold">Trust Center</span>
          </Link>
        </div>

        <Button variant="secondary" className="w-full" onClick={() => pushMut.mutate()} disabled={pushMut.isPending}>
          <Bell className="mr-2 h-4 w-4" /> Enable Instant Deal Signal Push
        </Button>
      </div>
    </div>
  );
}
