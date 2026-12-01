import { useState } from 'react';
import { Crown, Navigation, Phone } from 'lucide-react';
import { useToast } from './Toast.jsx';
import { Alert, Spinner } from './ui.jsx';
import { useLive } from '../hooks/useLive.js';
import { api } from '../services/api.js';

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const nav = (p) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${p.latitude},${p.longitude}`;
const shortPlace = (s = '') => s.split(',')[0];

/**
 * Premium drivers' Delta Prime trip: pick up everyone at the hub, then drop off in route order.
 * Steps: arrived at hub -> everyone aboard (start) -> drop each rider (the last drop completes the trip).
 */
export default function PrimeDriverCard() {
  const { toast } = useToast();
  const { data, error, refresh, setData } = useLive(() => api.prime.driverTrip().then((r) => r.trip), { intervalMs: 2000 });
  const [busy, setBusy] = useState(null);
  const [pins, setPins] = useState({}); // booking_id -> the PIN the rider reads out at the hub
  const trip = data;
  const usesPins = Boolean(trip?.stops?.some((s) => s.pin_required));
  const checkedIn = trip?.stops?.filter((s) => s.status === 'onboard').length ?? 0;
  const waiting = trip?.stops?.filter((s) => s.status === 'booked') ?? [];

  async function act(action, bookingId, pin) {
    setBusy(bookingId ?? action);
    try {
      const r = await api.prime.driverAction(trip.id, action, bookingId, pin);
      if (action === 'board') toast({ tone: 'success', title: 'Rider checked in' });
      setData(r.trip.status === 'completed' ? null : r.trip);
      if (r.trip.status === 'completed') toast({ tone: 'success', title: 'Prime trip complete', body: 'Everyone has been dropped off.' });
    } catch (e) { toast({ tone: 'warn', title: 'Couldn’t update the trip', body: e.message }); refresh(); } finally { setBusy(null); }
  }

  return (
    <section className="space-y-4 rounded-3xl bg-gradient-to-br from-[#141821] to-[#262c3b] p-5 text-white ring-1 ring-[#f2d58a]/25">
      <p className="flex items-center gap-2 text-xs font-semibold tracking-widest text-[#f2d58a]"><Crown className="h-4 w-4" aria-hidden />DELTA PRIME</p>
      {error && !trip ? <Alert tone="warn">{error.message}</Alert> : !trip ? (
        <p className="text-sm text-white/70">No Prime trip yet. Stay online: a Prime ride leaving soon goes to the nearest premium driver.</p>
      ) : (
        <>
          <div>
            <p className="text-lg font-semibold">
              {trip.status === 'confirmed' ? `Pick up at ${trip.hub.name}` : trip.status === 'boarding' ? `At ${trip.hub.name}: board everyone` : 'Drop-offs'}
            </p>
            <p className="text-xs text-white/60">Departs {time(trip.departure_at)} · {trip.stops.length} rider{trip.stops.length > 1 ? 's' : ''} · {trip.hub.area}</p>
          </div>
          <ol className="space-y-2">
            {trip.stops.map((s) => (
              <li key={s.booking_id} className="flex items-center gap-3 rounded-2xl bg-white/5 px-3 py-2.5 ring-1 ring-white/10">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#f2d58a]/15 text-xs font-bold text-[#f2d58a]">{s.order}</span>
                <span className="min-w-0 flex-1 text-sm"><span className="font-semibold">{s.rider.name}</span><span className="block truncate text-xs text-white/60">{shortPlace(s.dropoff.label)}</span></span>
                {s.rider.phone && <a href={`tel:${s.rider.phone.replace(/[^\d+]/g, '')}`} className="grid h-9 w-9 place-items-center rounded-full bg-white/10 hover:bg-white/20" aria-label={`Call ${s.rider.name}`}><Phone className="h-4 w-4" aria-hidden /></a>}
                {trip.status === 'in_progress' && s.status === 'onboard' && (
                  <button className="rounded-full bg-[#f2d58a] px-3 py-1.5 text-xs font-semibold text-ink" disabled={Boolean(busy)} onClick={() => act('drop', s.booking_id)}>
                    {busy === s.booking_id ? <Spinner /> : 'Dropped'}
                  </button>
                )}
                {s.status === 'dropped' && <span className="text-xs text-white/60">Dropped</span>}
                {trip.status === 'boarding' && s.status === 'onboard' && <span className="rounded-full bg-[#D7FF3C]/15 px-2.5 py-1 text-xs font-semibold text-[#D7FF3C]">Checked in</span>}
                {trip.status === 'boarding' && s.status === 'booked' && s.pin_required && (
                  // Check this rider in with the 4-digit PIN from their app.
                  <form className="flex shrink-0 items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); act('board', s.booking_id, pins[s.booking_id]); }}>
                    <input value={pins[s.booking_id] ?? ''} onChange={(e) => setPins({ ...pins, [s.booking_id]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                      inputMode="numeric" autoComplete="one-time-code" maxLength={4} placeholder="PIN" aria-label={`${s.rider.name}’s 4-digit PIN`}
                      className="mono w-[4.5rem] rounded-full bg-white/10 px-3 py-1.5 text-center text-sm tracking-[0.25em] text-white ring-1 ring-white/20 placeholder:tracking-normal placeholder:text-white/40 focus:outline-none focus:ring-[#D7FF3C]" />
                    <button className="rounded-full bg-[#f2d58a] px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-45" disabled={Boolean(busy) || (pins[s.booking_id] ?? '').length !== 4}>
                      {busy === s.booking_id ? <Spinner /> : 'Check in'}
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            {trip.status === 'confirmed' && <>
              <a className="btn-outline !bg-white/10 !text-white !ring-white/20 flex-1" target="_blank" rel="noreferrer" href={nav(trip.hub)}><Navigation className="h-4 w-4" aria-hidden />Navigate to hub</a>
              <button className="btn-volt flex-1" disabled={Boolean(busy)} onClick={() => act('arrive')}>{busy === 'arrive' && <Spinner />}I’ve arrived</button>
            </>}
            {trip.status === 'boarding' && (usesPins ? (
              <button className="btn-volt w-full" disabled={Boolean(busy) || checkedIn === 0}
                onClick={() => {
                  if (waiting.length && !window.confirm(`${waiting.map((s) => s.rider.name).join(', ')} ${waiting.length > 1 ? 'haven’t' : 'hasn’t'} checked in. Start without them? They’ll be marked as a no-show.`)) return;
                  act('start');
                }}>
                {busy === 'start' && <Spinner />}{checkedIn === 0 ? 'Check in riders with their PIN' : `Start with ${checkedIn} rider${checkedIn > 1 ? 's' : ''}`}
              </button>
            ) : <button className="btn-volt w-full" disabled={Boolean(busy)} onClick={() => act('start')}>{busy === 'start' && <Spinner />}Everyone’s aboard · start</button>)}
            {trip.status === 'in_progress' && (() => {
              const next = trip.stops.find((s) => s.status === 'onboard');
              return next ? <a className="btn-outline !bg-white/10 !text-white !ring-white/20 w-full" target="_blank" rel="noreferrer" href={nav(next.dropoff)}><Navigation className="h-4 w-4" aria-hidden />Navigate to {shortPlace(next.dropoff.label)}</a> : null;
            })()}
          </div>
        </>
      )}
    </section>
  );
}
