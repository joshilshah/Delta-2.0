import { useRef, useState } from 'react';
import {
  ArrowRight, BadgeCheck, Car, Check, Clock3, Crown, Leaf, MapPin, Phone, ShieldCheck, Sparkles, Users, X,
} from 'lucide-react';
import { Page } from '../../components/Layout.jsx';
import MapView from '../../components/MapView.jsx';
import PlaceInput from '../../components/PlaceInput.jsx';
import { useToast } from '../../components/Toast.jsx';
import { Alert, Avatar, Plate, SkeletonCard, Spinner } from '../../components/ui.jsx';
import { celebrate } from '../../lib/celebrate.js';
import { inr } from '../../lib/format.js';
import { confirmCancellation } from '../../lib/cancellation.js';
import PinCard from '../../components/PinCard.jsx';
import ShareWithContacts from '../../components/ShareWithContacts.jsx';
import { useLive } from '../../hooks/useLive.js';
import { api } from '../../services/api.js';

// Where Bengaluru's leaders actually commute to (quick picks; any address works).
const OFFICES = [
  { address: 'Embassy Golf Links, Domlur', latitude: 12.9563, longitude: 77.6474 },
  { address: 'Manyata Tech Park, Hebbal', latitude: 13.0475, longitude: 77.6210 },
  { address: 'ITPL, Whitefield', latitude: 12.9866, longitude: 77.7370 },
  { address: 'RMZ Ecospace, Bellandur', latitude: 12.9269, longitude: 77.6806 },
  { address: 'UB City, Vittal Mallya Road', latitude: 12.9716, longitude: 77.5960 },
  { address: 'Electronic City Phase 1', latitude: 12.8452, longitude: 77.6602 },
];
const SENIORITY = [['cxo', 'CXO (CEO, CTO, CFO…)'], ['founder', 'Founder'], ['vp', 'Vice President'], ['director', 'Director'], ['senior_manager', 'Senior manager'], ['other', 'Other']];
const INDUSTRIES = ['Fintech', 'SaaS', 'Healthtech', 'E-commerce', 'Consulting', 'Banking', 'Manufacturing', 'Logistics', 'Media', 'Mobility', 'Other'];
const INTERESTS = ['AI', 'Startups', 'Investing', 'Product', 'Design', 'Cricket', 'Golf', 'Running', 'Yoga', 'Books', 'Music', 'Travel'];
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const shortPlace = (s = '') => s.split(',')[0];

function PrimeBadge({ className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#1b1f2a] to-[#2b3142] px-3 py-1 text-xs font-semibold tracking-wide text-[#f2d58a] ring-1 ring-[#f2d58a]/30 ${className}`}>
      <Crown className="h-3.5 w-3.5" aria-hidden />DELTA PRIME
    </span>
  );
}

function Intro() {
  const points = [
    [Users, 'Max 3 per car', 'Ride with verified leaders heading your way, matched by time, route and interests.'],
    [Car, 'Premium fleet only', 'Executive sedans and professional chauffeurs, every time.'],
    [Clock3, 'Your commute, predictable', 'Book your usual departure; the car is assigned 10 minutes before.'],
    [Leaf, 'One car instead of three', 'Bengaluru is too crowded to travel alone.'],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {points.map(([Icon, t, d]) => (
        <div key={t} className="rounded-3xl bg-surface p-4 ring-1 ring-line">
          <Icon className="h-5 w-5 text-accent" aria-hidden />
          <p className="mt-2 font-semibold">{t}</p>
          <p className="text-sm text-muted">{d}</p>
        </div>
      ))}
    </div>
  );
}

function ApplyForm({ hubs, existing, onDone }) {
  const [form, setForm] = useState(() => ({
    designation: existing?.designation ?? '', seniority: existing?.seniority ?? 'cxo', company: existing?.company ?? '',
    industry: existing?.industry ?? 'Fintech', linkedin_url: existing?.linkedin_url ?? '', home_hub_id: existing?.home_hub_id ?? hubs[0]?.id ?? '',
    interests: existing?.interests ?? [], consent: false,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const toggle = (i) => setForm({ ...form, interests: form.interests.includes(i) ? form.interests.filter((x) => x !== i) : [...form.interests, i].slice(0, 8) });
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { onDone((await api.prime.apply(form)).member); } catch (err) { setError(err.details?.[0]?.message ?? err.message); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="card space-y-5">
      <div>
        <h2 className="text-xl font-semibold">Apply for Delta Prime</h2>
        <p className="text-sm text-muted">Prime is for senior professionals. Your details help us match you with like-minded co-riders.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="p-title">Title</label><input id="p-title" className="input" value={form.designation} onChange={set('designation')} required maxLength={80} placeholder="Chief Technology Officer" /></div>
        <div><label className="label" htmlFor="p-company">Company</label><input id="p-company" className="input" value={form.company} onChange={set('company')} required maxLength={80} /></div>
        <div><label className="label" htmlFor="p-sen">Seniority</label>
          <select id="p-sen" className="input" value={form.seniority} onChange={set('seniority')}>{SENIORITY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div><label className="label" htmlFor="p-ind">Industry</label>
          <select id="p-ind" className="input" value={form.industry} onChange={set('industry')}>{INDUSTRIES.map((i) => <option key={i}>{i}</option>)}</select></div>
        <div><label className="label" htmlFor="p-hub">Home (pickup hub)</label>
          <select id="p-hub" className="input" value={form.home_hub_id} onChange={set('home_hub_id')}>{hubs.map((h) => <option key={h.id} value={h.id}>{h.name} · {h.area}</option>)}</select></div>
        <div><label className="label" htmlFor="p-li">LinkedIn <span className="text-muted">(optional, speeds up verification)</span></label>
          <input id="p-li" className="input" value={form.linkedin_url} onChange={set('linkedin_url')} placeholder="https://www.linkedin.com/in/…" /></div>
      </div>
      <div>
        <p className="label">Interests <span className="text-muted">(we match co-riders on these)</span></p>
        <div className="flex flex-wrap gap-2">
          {INTERESTS.map((i) => (
            <button type="button" key={i} onClick={() => toggle(i)} aria-pressed={form.interests.includes(i)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 transition ${form.interests.includes(i) ? 'bg-fg text-canvas ring-fg' : 'bg-surface-2 ring-line hover:ring-fg/30'}`}>{i}</button>
          ))}
        </div>
      </div>
      <label className="flex items-start gap-3 rounded-2xl bg-surface-2 p-4 text-sm ring-1 ring-line">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#2F5BFF]" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
        <span>Co-riders may see my <b>first name, title, company, industry and interests</b>. My phone number and email are never shared with co-riders.</span>
      </label>
      {error && <Alert>{error}</Alert>}
      <button className="btn-primary btn-lg w-full" disabled={busy}>{busy && <Spinner />} {existing ? 'Update my Prime profile' : 'Apply for Prime'}</button>
    </form>
  );
}

const departureOptions = () => {
  const now = Date.now();
  const slots = [{ label: 'Leave now', iso: new Date(now + 5 * 60_000).toISOString(), hint: 'in ~5 min' }];
  const next = new Date(now); next.setMinutes(next.getMinutes() < 30 ? 30 : 60, 0, 0);
  for (let i = 0; i < 5; i += 1) {
    const d = new Date(next.getTime() + i * 30 * 60_000);
    if (d.getTime() - now > 15 * 60_000) slots.push({ label: time(d.toISOString()), iso: d.toISOString() });
  }
  return slots.slice(0, 5);
};

/** One matched ride. Only the best match (`best`) gets the filled button, so the recommended choice is obvious. */
function MatchCard({ m, seatPrice, busy, onJoin, best = false }) {
  return (
    <li className={`rounded-3xl bg-surface p-4 ${best ? 'ring-2 ring-fg' : 'ring-1 ring-line'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {best && <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">Best match</p>}
          <p className="text-lg font-semibold">Leaves {time(m.departure_at)}</p>
          <p className="text-xs text-muted">{m.seats_left} of {m.seats_total} seats left · {m.detour_km ? `+${m.detour_km} km detour` : 'no detour'}</p>
        </div>
        <span className="chip !bg-accent/10 !text-accent !ring-accent/30"><Sparkles className="h-3.5 w-3.5" aria-hidden />{m.match_score}% match</span>
      </div>
      <ul className="mt-3 space-y-2">
        {m.co_riders.map((r, i) => (
          <li key={i} className="flex items-center gap-3">
            <Avatar name={r.name} size="h-9 w-9 text-xs" />
            <span className="min-w-0 text-sm"><span className="font-semibold">{r.name}</span> · {r.designation}<span className="block truncate text-xs text-muted">{r.company} · {r.industry}{r.dropoff ? ` · drops at ${r.dropoff}` : ''}</span></span>
          </li>
        ))}
      </ul>
      <ul className="mt-3 space-y-1 text-xs text-fg-soft">
        {m.reasons.map((r) => <li key={r} className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5 text-success" aria-hidden />{r}</li>)}
      </ul>
      <button className={`${best ? 'btn-primary' : 'btn-outline'} mt-4 w-full`} disabled={busy} onClick={onJoin}>{busy ? <Spinner /> : <>Join this ride · {inr(seatPrice)}</>}</button>
    </li>
  );
}

function Planner({ hubs, member, onBooked }) {
  const { toast } = useToast();
  const [hubId, setHubId] = useState(member.home_hub_id ?? hubs[0]?.id);
  const [dest, setDest] = useState(null);
  const [slots] = useState(departureOptions); // computed once per visit
  const [when, setWhen] = useState(slots[0].iso);
  const [result, setResult] = useState(null);
  const resultsRef = useRef(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const hub = hubs.find((h) => h.id === hubId);

  async function find() {
    setBusy('search'); setError(null); setResult(null);
    try {
      setResult(await api.prime.search({ hub_id: hubId, destination: dest, departure_at: when }));
      // The next step is in the results: bring them into view (on phones they start below the fold).
      setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    } catch (e) { setError(e.message); } finally { setBusy(null); }
  }
  async function book(tripId) {
    setBusy(tripId ?? 'new'); setError(null);
    try {
      const r = await api.prime.book({ hub_id: hubId, destination: dest, departure_at: when, ...(tripId ? { trip_id: tripId } : {}) });
      celebrate();
      toast({ tone: 'success', title: tripId ? 'You’re in. Seat confirmed' : 'Your Prime ride is set', body: 'We’ll assign your premium car 10 minutes before departure.' });
      onBooked(r);
    } catch (e) { setError(e.message); find(); } finally { setBusy(null); }
  }

  return (
    <section className="space-y-5">
      <div className="card space-y-4">
        <div><label className="label" htmlFor="pl-hub">Pickup hub</label>
          <select id="pl-hub" className="input" value={hubId} onChange={(e) => { setHubId(e.target.value); setResult(null); }}>
            {hubs.map((h) => <option key={h.id} value={h.id}>{h.name} · {h.area}</option>)}
          </select></div>
        <div>
          <PlaceInput label="Office" placeholder="Where are you headed?" value={dest} onChange={(d) => { setDest(d); setResult(null); }} variant="destination" near={hub} />
          <div className="mt-2 flex flex-wrap gap-2">
            {OFFICES.map((o) => (
              <button key={o.address} type="button" onClick={() => { setDest(o); setResult(null); }}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition ${dest?.address === o.address ? 'bg-fg text-canvas ring-fg' : 'bg-surface-2 ring-line hover:ring-fg/30'}`}>{shortPlace(o.address)}</button>
            ))}
          </div>
        </div>
        <div>
          <p className="label">Departure</p>
          <div className="flex flex-wrap gap-2">
            {slots.map((s) => (
              <button key={s.iso} type="button" onClick={() => { setWhen(s.iso); setResult(null); }} aria-pressed={when === s.iso}
                className={`rounded-2xl px-3.5 py-2 text-sm font-medium ring-1 transition ${when === s.iso ? 'bg-accent text-white ring-accent' : 'bg-surface-2 ring-line hover:ring-fg/30'}`}>
                {s.label}{s.hint && <span className="ml-1 text-xs opacity-75">{s.hint}</span>}
              </button>
            ))}
          </div>
        </div>
        {/* Primary until there are results; then the results hold the next step and this becomes "Search again". */}
        <button className={`${result ? 'btn-outline' : 'btn-primary'} btn-lg w-full`} disabled={!dest || Boolean(busy)} onClick={find}>{busy === 'search' ? <Spinner /> : <Users className="h-5 w-5" aria-hidden />} {result ? 'Search again' : 'Find co-riders'}</button>
        {error && <Alert>{error}</Alert>}
      </div>

      {result && (
        <div ref={resultsRef} className="animate-rise scroll-mt-24 space-y-4">
          <div className="rounded-3xl bg-ink p-5 text-white">
            <p className="text-xs uppercase tracking-widest text-white/60">Your Prime seat</p>
            <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
              <p className="num text-4xl font-semibold">{inr(result.quote.seat_price)}</p>
              <div className="text-right text-xs text-white/70">
                <p>Private premium car <span className="line-through">{inr(result.quote.private_premium_fare)}</span></p>
                <p>Regular solo cab {inr(result.quote.standard_fare)}</p>
              </div>
            </div>
            <p className="mt-2 text-xs text-white/60">Premium car, shared with at most 2 verified leaders. The price is locked when you book.</p>
          </div>
          <h3 className="text-lg font-semibold">{result.matches.length ? `${result.matches.length} Prime ride${result.matches.length > 1 ? 's' : ''} going your way` : 'No rides going your way yet'}</h3>
          {result.matches.length > 0 && (
            <ul className="space-y-3">{result.matches.map((m, i) => <MatchCard key={m.trip_id} m={m} best={i === 0} seatPrice={result.quote.seat_price} busy={busy === m.trip_id} onJoin={() => book(m.trip_id)} />)}</ul>
          )}
          <button className={`${result.matches.length ? 'btn-outline' : 'btn-primary'} btn-lg w-full`} disabled={Boolean(busy)} onClick={() => book(null)}>
            {busy === 'new' ? <Spinner /> : <Crown className="h-4 w-4" aria-hidden />} Start a new Prime ride at {time(when)}
          </button>
          <p className="text-center text-xs text-muted">Others heading your way can join your ride until the car arrives.</p>
        </div>
      )}
    </section>
  );
}

const STEPS = [['forming', 'Matched'], ['confirmed', 'Car assigned'], ['boarding', 'At the hub'], ['in_progress', 'On the way'], ['completed', 'Arrived']];

function LiveTrip({ ride, onChanged }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const { trip, booking } = ride;
  const idx = STEPS.findIndex(([s]) => s === trip.status);
  const mine = trip.stops.find((s) => s.mine);
  const others = trip.stops.filter((s) => !s.mine);
  const headline = {
    forming: `Leaving ${time(trip.departure_at)} from ${trip.hub.name}`,
    confirmed: `${trip.driver?.name?.split(' ')[0] ?? 'Your chauffeur'} is heading to ${trip.hub.name}`,
    boarding: `Your car is at ${trip.hub.name}`,
    in_progress: mine?.status === 'dropped' ? 'You’ve arrived' : 'On the way to the office',
    completed: 'You’ve arrived',
  }[trip.status];
  async function cancel() {
    const ok = trip.driver
      ? await confirmCancellation(() => api.prime.cancellationQuote(booking.id), { what: 'Prime seat', who: 'chauffeur', priceLabel: 'seat price' })
      : window.confirm('Cancel your Prime seat? It’s free until a car is on its way.');
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.prime.cancel(booking.id);
      toast({ title: 'Seat cancelled', body: r.cancellation_fee ? `A ${inr(r.cancellation_fee)} cancellation fee applies; it goes to your chauffeur.` : 'Nothing was charged.' });
      onChanged();
    } catch (e) { toast({ tone: 'warn', title: 'Couldn’t cancel', body: e.message }); } finally { setBusy(false); }
  }
  return (
    <section className="space-y-5">
      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><PrimeBadge />{trip.is_demo && <span className="chip">Demo ride</span>}</div>
        <h2 className="text-[28px] font-semibold leading-tight">{headline}</h2>
        <ol className="grid grid-cols-5 gap-1.5" aria-label="Ride progress">
          {STEPS.map(([s, label], i) => (
            <li key={s} className="space-y-1"><div className={`h-1.5 rounded-full ${i <= idx ? 'bg-accent' : 'bg-line'}`} /><p className={`text-[11px] ${i <= idx ? 'font-semibold' : 'text-muted'}`}>{label}</p></li>
          ))}
        </ol>
        <div className="overflow-hidden rounded-3xl">
          <MapView pickup={trip.hub} destination={mine?.dropoff} driver={trip.driver?.location} status={trip.status === 'in_progress' ? 'in_progress' : 'accepted'}
            approach={['confirmed', 'boarding'].includes(trip.status)} pickupLabel={trip.hub.name} />
        </div>
      </div>

      {/* Boarding PIN: the chauffeur checks each rider in with their own PIN at the hub. */}
      <PinCard pin={booking.board_pin} who="chauffeur" note={trip.status === 'boarding' ? 'Your car is here. Tell your chauffeur this PIN as you get in.' : undefined} />

      {trip.driver ? (
        <div className="card flex items-center gap-4">
          <Avatar name={trip.driver.name} />
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Your chauffeur</p>
            <p className="truncate text-lg font-semibold">{trip.driver.name}</p>
            <p className="truncate text-sm text-muted">{trip.driver.vehicle_model}</p>
            <Plate className="mt-2">{trip.driver.vehicle_registration}</Plate>
          </div>
          {trip.driver.phone && <a href={`tel:${trip.driver.phone.replace(/[^\d+]/g, '')}`} className="btn-accent btn-icon !h-12 !w-12" aria-label="Call your chauffeur"><Phone className="h-5 w-5" aria-hidden /></a>}
        </div>
      ) : (
        <div className="card flex items-center gap-3 text-sm text-muted"><Car className="h-5 w-5" aria-hidden />A premium car is assigned 10 minutes before departure.</div>
      )}

      {/* Trusted contacts follow this rider's seat live: chauffeur on the way, at the hub, until their own drop-off. */}
      <ShareWithContacts key={booking.id} ride={{ id: booking.id, driver: trip.driver }} create={api.prime.share} label="a Delta Prime ride"
        live={['booked', 'onboard'].includes(booking.status) && ['confirmed', 'boarding', 'in_progress'].includes(trip.status)} />

      <div className="card space-y-3">
        <p className="font-semibold">Riding with</p>
        {others.length ? others.map((s) => (
          <div key={s.booking_id} className="flex items-center gap-3">
            <Avatar name={s.rider.name} size="h-10 w-10 text-xs" />
            <span className="min-w-0 flex-1 text-sm"><span className="font-semibold">{s.rider.name}</span> · {s.rider.designation}<span className="block truncate text-xs text-muted">{s.rider.company} · drops at {shortPlace(s.dropoff.label)}</span></span>
            {s.status === 'dropped' && <span className="chip">Dropped</span>}
          </div>
        )) : <p className="text-sm text-muted">Just you so far. Leaders heading your way can still join.</p>}
        <div className="flex items-center justify-between border-t border-line pt-3 text-sm">
          <span className="text-muted">Your drop-off: stop {mine?.order} of {trip.stops.length} · {shortPlace(booking.dropoff_label)}</span>
          <span className="num font-semibold">{inr(booking.seat_price)}</span>
        </div>
      </div>
      {booking.status === 'booked' && ['forming', 'confirmed', 'boarding'].includes(trip.status) && (
        <button className="btn-danger w-full" disabled={busy} onClick={cancel}><X className="h-4 w-4" aria-hidden />Cancel my seat</button>
      )}
      {trip.status === 'completed' && <button className="btn-primary w-full" onClick={onChanged}>Plan my next Prime ride <ArrowRight className="h-4 w-4" aria-hidden /></button>}
    </section>
  );
}

/** Delta Prime: premium shared commutes for verified leaders. */
export default function Prime() {
  const hubs = useLive(() => api.prime.hubs().then((r) => r.hubs), { intervalMs: 600_000 });
  const mem = useLive(() => api.prime.membership().then((r) => r.member), { intervalMs: 30_000 });
  // While a ride is live, refresh every 1.5 s so each step (car assigned → at the hub → on the way → arrived)
  // shows up straight away; otherwise every 3 s.
  const [liveTrip, setLiveTrip] = useState(false);
  const ride = useLive(() => api.prime.ride().then((r) => { setLiveTrip(['forming', 'confirmed', 'boarding', 'in_progress'].includes(r?.trip?.status)); return r; }),
    { intervalMs: liveTrip ? 1500 : 3000, enabled: mem.data?.status === 'approved' });
  const [editing, setEditing] = useState(false);
  const [dismissed, setDismissed] = useState(null);
  const member = mem.data;

  if (hubs.loading || mem.loading) return <Page className="max-w-2xl"><SkeletonCard lines={6} /></Page>;
  const error = hubs.error ?? (mem.error && !mem.data ? mem.error : null);
  const showTrip = ride.data?.trip && !(ride.data.trip.status === 'completed' && dismissed === ride.data.trip.id);

  return (
    <Page className="max-w-2xl space-y-5">
      {member?.status === 'approved' ? (
        // Members came to book: a one-line title, straight to the planner (Uber/Rapido style).
        <header className="flex items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-[28px] font-semibold leading-none"><Crown className="h-6 w-6 text-[#c9a64a]" aria-hidden />Prime</h1>
          <span className="flex items-center gap-2">
            <span className="chip"><ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden />Verified</span>
            <button className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => setEditing((e) => !e)}>{editing ? 'Close' : 'Profile'}</button>
          </span>
        </header>
      ) : (
        <header className="space-y-3">
          <PrimeBadge />
          <h1 className="text-[34px] font-semibold leading-[1.05]">Your commute, <span className="serif text-accent">upgraded.</span></h1>
          <p className="text-fg-soft">A premium car to the office, shared with at most two verified leaders going your way.</p>
        </header>
      )}
      {error && <Alert>{error.code === 'MIGRATION_REQUIRED' ? 'Delta Prime needs a database update (migration 8).' : error.message}</Alert>}

      {!member && !error && <><Intro /><ApplyForm hubs={hubs.data ?? []} onDone={(m) => mem.setData(m)} /></>}
      {member?.status === 'pending' && (
        <div className="card space-y-2 text-center">
          <BadgeCheck className="mx-auto h-8 w-8 text-accent" aria-hidden />
          <p className="text-lg font-semibold">Application received</p>
          <p className="text-sm text-muted">We verify every Prime member. You’ll be able to book as soon as you’re approved.</p>
        </div>
      )}
      {member?.status === 'rejected' && (
        <Alert>Your Prime application wasn’t approved{member.review_note ? `: ${member.review_note}` : '.'} You can update your details and apply again.</Alert>
      )}
      {member?.status === 'rejected' && <ApplyForm hubs={hubs.data ?? []} existing={member} onDone={(m) => mem.setData(m)} />}

      {member?.status === 'approved' && (
        <>
          {editing && <ApplyForm hubs={hubs.data ?? []} existing={member} onDone={(m) => { mem.setData(m); setEditing(false); }} />}
          {showTrip
            ? <LiveTrip ride={ride.data} onChanged={() => { setDismissed(ride.data.trip.id); ride.refresh(); }} />
            : <Planner hubs={hubs.data ?? []} member={member} onBooked={(r) => ride.setData(r)} />}
        </>
      )}
      {member?.status !== 'approved' && (
        <p className="flex items-center gap-1.5 text-xs text-muted"><MapPin className="h-3.5 w-3.5" aria-hidden />Launching at Bengaluru’s premium residences: {(hubs.data ?? []).map((h) => h.name).join(', ')}.</p>
      )}
    </Page>
  );
}
