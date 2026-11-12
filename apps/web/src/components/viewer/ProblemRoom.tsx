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

/** The problem and its proof. No tagline. Unavailable uses the room the screening already shows. */
export function ProblemRoom({ room }: { room: ProblemRoomPayload }) {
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
        <ul className="grid gap-2 text-sm text-white/80">
          {room.assumptions.map((item) => (
            <li key={item.id}>
              {item.name}: {item.value === null ? 'unknown' : `${item.value} ${item.unit}`}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
