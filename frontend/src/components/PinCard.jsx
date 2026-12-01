import { KeyRound } from 'lucide-react';

/** The rider's 4-digit ride PIN, shown big so it can be read out at the car door. */
export default function PinCard({ pin, who = 'driver', note }) {
  if (!pin) return null;
  return (
    <div className="flex items-center gap-4 rounded-3xl bg-surface-2 p-4 ring-2 ring-accent/40" role="status" aria-live="polite">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent/10 text-accent"><KeyRound className="h-5 w-5" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">Your ride PIN</p>
        <p className="text-sm text-fg-soft">{note ?? `Tell your ${who} this PIN when you get in. Never share it before then.`}</p>
      </div>
      <p className="num mono shrink-0 text-[32px] font-semibold tracking-[0.18em]" aria-label={`PIN ${pin.split('').join(' ')}`}>{pin}</p>
    </div>
  );
}
