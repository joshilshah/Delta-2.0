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
  const { data, error, refresh, setData } = useLive(() => api.prime.driverTrip().then((r) => r.trip), { intervalMs: 4000 });
  const [busy, setBusy] = useState(null);
  const trip = data;

  async function act(action, bookingId) {
    setBusy(bookingId ?? action);
    try {
      const r = await api.prime.driverAction(trip.id, action, bookingId);
      setData(r.trip.status === 'completed' ? null : r.trip);
      if (r.trip.status === 'completed') toast({ tone: 'success', title: 'Prime trip complete', body: 'Everyone has been dropped off.' });
    } catch (e) { toast({ tone: 'warn', title: 'Couldn’t update the trip', body: e.message }); refresh(); } finally { setBusy(null); }
  }

  return (
    <section className="space-y-4 rounded-3xl bg-gradient-to-br from-[#141821] to-[#262c3b] p-5 text-white ring-1 ring-[#f2d58a]/25">
      <p className="flex items-center gap-2 text-xs font-semibold tracking-widest text-[#f2d58a]"><Crown className="h-4 w-4" aria-hidden />DELTA PRIME</p>
      {error && !trip ? <Alert tone="warn">{error.message}</Alert> : !trip ? (
        <p className="text-sm text-white/70">No Prime trip assigned yet. Prime trips are assigned 10 minutes before departure; stay online near a Prime hub.</p>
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
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            {trip.status === 'confirmed' && <>
              <a className="btn-outline !bg-white/10 !text-white !ring-white/20 flex-1" target="_blank" rel="noreferrer" href={nav(trip.hub)}><Navigation className="h-4 w-4" aria-hidden />Navigate to hub</a>
              <button className="btn-volt flex-1" disabled={Boolean(busy)} onClick={() => act('arrive')}>{busy === 'arrive' && <Spinner />}I’ve arrived</button>
            </>}
            {trip.status === 'boarding' && <button className="btn-volt w-full" disabled={Boolean(busy)} onClick={() => act('start')}>{busy === 'start' && <Spinner />}Everyone’s aboard · start</button>}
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
