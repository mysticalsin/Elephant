import {
  Briefcase,
  CheckCircle2,
  Copy,
  ExternalLink,
  Lock,
  Plus,
  Trash2,
  Video,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { toast } from '@/components/ui/toast';
import { useCreateDealRoom, useDealRooms, useDeleteDealRoom } from '@/lib/deal-rooms';

/** Staff Unified Deal Rooms Manager (/deal-rooms) (#11-#18). */
export default function DealRoomsPage() {
  const rooms = useDealRooms();
  const createRoom = useCreateDealRoom();
  const deleteRoom = useDeleteDealRoom();

  const [title, setTitle] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountDomain, setAccountDomain] = useState('');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [requireNda, setRequireNda] = useState(true);

  const copyLink = (path: string) => {
    const full = `${window.location.origin}${path}`;
    void navigator.clipboard?.writeText(full);
    toast({ title: 'Deal Room link copied' });
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Deal rooms"
        description="Unite customer stories, multi-file document packs, mutual action plans, clickwrap NDAs, interactive ROI calculators, and Ask-This-Room AI on one buyer link."
      />

      <form
        className="rounded-2xl border border-border bg-card p-6 grid gap-4 md:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim() || !accountName.trim()) return;
          await createRoom.mutateAsync({
            title: title.trim(),
            accountName: accountName.trim(),
            accountDomain: accountDomain.trim(),
            welcomeMessage: welcomeMessage.trim(),
            requireNda,
            milestones: [
              { title: 'Executive proof & video walkthrough', ownerSide: 'joint', ownerName: 'Champion' },
              { title: 'Security, NDA & SOC2 sign-off', ownerSide: 'buyer', ownerName: 'Infosec' },
              { title: 'CFO ROI business case approval', ownerSide: 'buyer', ownerName: 'Finance' },
              { title: 'Production pilot go-live', ownerSide: 'joint', ownerName: 'Delivery Team' },
            ],
          });
          setTitle('');
          setAccountName('');
          setAccountDomain('');
          setWelcomeMessage('');
          toast({ title: 'Unified Deal Room created' });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="room-title">Deal room title</Label>
          <Input
            id="room-title"
            placeholder="Northwind Freight — Q4 Enterprise Evaluation"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="room-account">Target account</Label>
          <Input
            id="room-account"
            placeholder="Northwind Freight"
            value={accountName}
            onChange={(e) => setAccountName(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="room-domain">Account domain</Label>
          <Input
            id="room-domain"
            placeholder="northwind-freight.io"
            value={accountDomain}
            onChange={(e) => setAccountDomain(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="room-msg">Executive welcome brief</Label>
          <Input
            id="room-msg"
            placeholder="Everything your team needs to validate ROI and security in one place."
            value={welcomeMessage}
            onChange={(e) => setWelcomeMessage(e.target.value)}
          />
        </div>
        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-4">
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={requireNda}
              onChange={(e) => setRequireNda(e.target.checked)}
              className="rounded border-border"
            />
            Require clickwrap NDA acceptance before opening room
          </label>
          <Button type="submit" disabled={createRoom.isPending}>
            <Plus className="h-4 w-4" />
            Create Deal Room
          </Button>
        </div>
      </form>

      <div className="grid gap-4">
        {(rooms.data?.items ?? []).length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
            No Deal Rooms yet. Create one above to combine videos, files, MAP milestones, ROI, and
            NDA sign-off on a single flagship buyer link.
          </div>
        ) : (
          (rooms.data?.items ?? []).map((room) => (
            <div
              key={room.id}
              className="rounded-2xl border border-border bg-card p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Briefcase className="h-4 w-4 text-primary" />
                  <h2 className="font-semibold">{room.title}</h2>
                  {room.requireNda && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      <Lock className="h-3 w-3" />
                      NDA Gate ({room.agreementCount} signed)
                    </span>
                  )}
                  {room.introVideoKey && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                      <Video className="h-3 w-3" />
                      Intro Bubble
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground flex items-center gap-3">
                  <span>{room.accountName}</span>
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    {room.milestonesDone}/{room.milestoneCount} MAP steps
                  </span>
                  <span>{room.roiCount} ROI cases</span>
                  <span>{room.annotationCount} comments</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                {room.roomUrl && (
                  <>
                    <Button variant="secondary" size="sm" onClick={() => copyLink(room.roomUrl!)}>
                      <Copy className="h-3.5 w-3.5" />
                      Copy link
                    </Button>
                    <Link
                      to={room.roomUrl}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
                    >
                      Open Room
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => deleteRoom.mutate(room.id)}
                  aria-label={`Delete ${room.title}`}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
