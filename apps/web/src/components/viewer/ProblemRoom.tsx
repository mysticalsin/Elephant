export interface ProblemAssumption {
  id: string;
  name: string;
  unit: string;
  min: number;
  max: number;
  value: number | null;
}

export type ProblemRoomPayload =
  | { available: false }
  | {
      available: true;
      statement: string;
      caveats: string | null;
      assumptions: ProblemAssumption[];
      brief?: { status: 'draft' | 'released'; body: string } | null;
    };

export interface AssumptionSave {
  assumptionId: string;
  value: number;
  unit: string;
}

/** The problem and its proof. No tagline. Unavailable uses the room the screening already shows. */
export function ProblemRoom({
  room,
  onSaveAssumption,
  onSaveBrief,
}: {
  room: ProblemRoomPayload;
  onSaveAssumption?: (input: AssumptionSave) => void;
  onSaveBrief?: (body: string) => void;
}) {
  if (!room.available) {
    return (
      <section className="grid content-start gap-3 rounded-3xl border border-white/10 bg-white/5 p-8">
        <h2 className="text-3xl font-bold text-white">These videos are no longer available</h2>
        <p className="text-white/75">The problem room is not available for this screening.</p>
      </section>
    );
  }
  return (
    <section aria-labelledby="problem-title" className="grid content-start gap-3 rounded-3xl border border-white/10 bg-white/5 p-8">
      <h2 id="problem-title" className="text-lg font-medium text-white">
        Problem
      </h2>
      <p className="text-white">{room.statement}</p>
      {room.caveats ? <p className="text-white/75">{room.caveats}</p> : null}
      {room.assumptions.length > 0 ? (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!onSaveAssumption) return;
            const data = new FormData(event.currentTarget);
            for (const item of room.assumptions) {
              const raw = data.get(item.id);
              if (typeof raw !== 'string' || raw.trim() === '') continue;
              const value = Number(raw);
              if (!Number.isFinite(value)) continue;
              onSaveAssumption({ assumptionId: item.id, value, unit: item.unit });
            }
          }}
        >
          <ul className="grid gap-2 text-sm text-white/80">
            {room.assumptions.map((item) => (
              <li key={item.id}>
                <label className="grid gap-1">
                  <span>
                    {item.name}: {item.value === null ? 'unknown' : `${item.value} ${item.unit}`}
                  </span>
                  <input
                    name={item.id}
                    type="number"
                    min={item.min}
                    max={item.max}
                    aria-label={item.name}
                    defaultValue={item.value ?? ''}
                    className="rounded-lg border border-white/15 bg-transparent px-3 py-2 text-white"
                  />
                </label>
              </li>
            ))}
          </ul>
          {onSaveAssumption ? (
            <button type="submit" className="w-fit rounded-full bg-yellow px-4 py-2 text-sm font-medium text-ink">
              Save
            </button>
          ) : null}
        </form>
      ) : null}
      {room.brief ? (
        <div className="grid gap-2">
          <p>
            <span className="text-white/60">{room.brief.status}</span>{' '}
            {room.brief.status === 'released' || !onSaveBrief ? <span>{room.brief.body}</span> : null}
          </p>
          {room.brief.status === 'draft' && onSaveBrief ? (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const body = String(new FormData(event.currentTarget).get('body') ?? '').trim();
                if (body) onSaveBrief(body);
              }}
            >
              <textarea
                name="body"
                aria-label="Champion brief"
                defaultValue={room.brief.body}
                className="min-h-24 rounded-lg border border-white/15 bg-transparent px-3 py-2 text-white"
              />
              <button type="submit" className="w-fit rounded-full bg-yellow px-4 py-2 text-sm font-medium text-ink">
                Save brief
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
