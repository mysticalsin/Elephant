export interface RoomWindow {
  opens: number;
  saves: number;
}

export type RoomMetricData =
  | { error: true }
  | {
      asOf: number;
      days30: RoomWindow;
      days90: RoomWindow;
      neverOpened: number;
    };

function WindowLine({ label, window }: { label: string; window: RoomWindow }) {
  if (window.opens === 0) {
    return (
      <p>
        {label}: <span>no rooms in this window</span>
      </p>
    );
  }
  return (
    <p>
      {label}: <span>{window.saves}</span> <span>of {window.opens}</span>
    </p>
  );
}

/** Opens and saves for the problem room. Not the watch-analytics report. */
export function RoomMetric({ metric }: { metric: RoomMetricData }) {
  if ('error' in metric) {
    return <p role="alert">The room count could not be computed.</p>;
  }
  const asOf = new Date(metric.asOf).toISOString();
  return (
    <section aria-labelledby="room-metric-title" className="grid gap-2">
      <h2 id="room-metric-title" className="text-xl font-medium text-heading">
        Problem room
      </h2>
      <WindowLine label="30 days" window={metric.days30} />
      <WindowLine label="90 days" window={metric.days90} />
      <p>Rooms that never opened: {metric.neverOpened}</p>
      <p>As of {asOf}</p>
    </section>
  );
}
