import { AppError } from '../errors.js';
import { haversineKm } from '../matching/geo.js';
import { DEFAULT_CANCELLATION, cancellationQuote } from './cancellationPolicy.js';

/**
 * DELTA PRIME: premium shared commutes for senior professionals.
 *
 *  - Membership: members apply with title, seniority, company, industry, home hub and interests. Senior roles are
 *    approved instantly when PRIME_AUTO_APPROVE=on (demo); everyone else is reviewed by an admin.
 *  - A Prime trip = one premium car leaving a hub (premium residential complex) at a set time, max 3 seats.
 *  - Matching: same hub, departure within ±windowMin, drop-offs on the way (small detour), ranked by time fit,
 *    detour and like-mindedness (shared industry / interests).
 *  - Pricing (from the normal fare engine for the member's own route, S):
 *      seat = S x seatMultiplier (~ a solo regular cab)   vs   private premium car = S x soloMultiplier
 *      the driver earns every seat sold (up to 3 seats).
 *  - Trip: forming -> confirmed (premium driver assigned assignLeadMin before departure) -> boarding (at the hub)
 *          -> in_progress (everyone aboard) -> each drop-off -> completed.
 */
const SENIOR = new Set(['cxo', 'founder', 'vp', 'director']);
const ACTIVE_BOOKING = ['booked', 'onboard'];
const OPEN_TRIP = ['forming', 'confirmed'];
const LIVE_TRIP = ['confirmed', 'boarding', 'in_progress'];
const ms = (iso) => new Date(iso).getTime();
const pt = (lat, lng) => ({ latitude: Number(lat), longitude: Number(lng) });
const km = (a, b) => haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
const lerp = (a, b, f) => pt(a.latitude + (b.latitude - a.latitude) * f, a.longitude + (b.longitude - a.longitude) * f);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const firstName = (n = '') => n.replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || 'Member';
const shortPlace = (s = '') => s.split(',')[0].trim();
const offsetKm = (p, distKm, bearingDeg) => {
  const r = (bearingDeg * Math.PI) / 180;
  return pt(p.latitude + (distKm * Math.cos(r)) / 110.57,
    p.longitude + (distKm * Math.sin(r)) / (111.32 * Math.cos((p.latitude * Math.PI) / 180)));
};

export function createPrimeService({ store, fareService, demoService, prime = {}, cancellation = DEFAULT_CANCELLATION, logger = console, now = () => Date.now() }) {
  const cfg = {
    seatMultiplier: 1.2,
    minimumFare: 100, // a Prime seat never costs less than the minimum fare
    soloMultiplier: 2.5,
    windowMin: 20,
    maxDetourKm: 3,
    assignLeadMin: 10,
    autoApprove: false,
    autopilotEmails: ['driver4@demo.ridehail.test', 'driver5@demo.ridehail.test'],
    // Demo autopilot pace (demo mode only): to the hub, boarding, and the drive (per km, clamped).
    demoPace: { toHubMs: 12_000, boardMs: 6_000, perKmMs: 4_000, minTripMs: 20_000, maxTripMs: 35_000 },
    // Sample co-riders for demos: the seeded fictional executives exec1..exec6@demo.ridehail.test only.
    sampleRider: /^exec\d+@demo\.ridehail\.test$/,
    ...prime,
  };

  // ---------------- helpers ----------------
  async function hubById(id) {
    const hub = (await store.listPrimeHubs()).find((h) => h.id === id);
    if (!hub) throw new AppError(404, 'PRIME_HUB_NOT_FOUND', 'Choose one of the Prime pickup hubs.');
    return hub;
  }

  async function requireMember(user) {
    if (user.role !== 'passenger') throw new AppError(403, 'PRIME_RIDERS_ONLY', 'Delta Prime is for rider accounts.');
    const m = await store.getPrimeMember(user.id);
    if (m?.status !== 'approved') {
      throw new AppError(403, 'PRIME_MEMBERSHIP_REQUIRED', m ? 'Your Prime membership is still under review.' : 'Apply for Delta Prime first.');
    }
    return m;
  }

  async function quote(hub, destination) {
    const fare = await fareService.estimate(pt(hub.latitude, hub.longitude), destination);
    const S = Number(fare.estimated_fare); // already at least the minimum fare
    const floor = (n) => Math.max(cfg.minimumFare, Math.round(n));
    const seat = floor(S * cfg.seatMultiplier);
    return {
      currency: 'INR',
      standard_fare: S,
      seat_price: seat,
      private_premium_fare: floor(S * cfg.soloMultiplier),
      driver_earns_full_car: seat * 3,
      distance_km: fare.distance_km,
      duration_minutes: fare.duration_minutes,
      route_source: fare.route_source,
    };
  }

  /** Public view of a member for co-riders: first name, title, company, industry. Never phone or email. */
  const coRider = (m, profile, booking) => ({
    name: `${firstName(profile?.full_name)}${profile?.full_name?.trim().includes(' ') ? ` ${profile.full_name.trim().split(/\s+/).pop()[0]}.` : ''}`,
    designation: m?.designation ?? null,
    company: m?.company ?? null,
    industry: m?.industry ?? null,
    interests: m?.interests ?? [],
    dropoff: booking ? shortPlace(booking.dropoff_label) : null,
  });

  async function membersFor(userIds) {
    const ids = [...new Set(userIds)];
    if (!ids.length) return new Map();
    const [members, profiles] = await Promise.all([
      store.listPrimeMembers({ user_id: { in: ids } }, ids.length),
      store.listProfilesByIds(ids),
    ]);
    return new Map(ids.map((id) => [id, { member: members.find((m) => m.user_id === id), profile: profiles.find((p) => p.id === id) }]));
  }

  /**
   * Extra km the shared route adds (the rider going further is taken via the nearer stop first):
   * hub -> near -> far  minus  hub -> far. 0 when the nearer stop lies exactly on the way. Infinity when both stops
   * are a real distance from the hub but in clearly different directions (more than 75 degrees apart).
   */
  function detourKm(hub, a, b) {
    const [near, far] = km(hub, a) <= km(hub, b) ? [a, b] : [b, a];
    const extra = km(hub, near) + km(near, far) - km(hub, far);
    if (km(hub, near) > 1.5) {
      const bearing = (p) => Math.atan2((p.longitude - hub.longitude) * Math.cos((hub.latitude * Math.PI) / 180), p.latitude - hub.latitude);
      let diff = Math.abs(bearing(a) - bearing(b)) * (180 / Math.PI);
      if (diff > 180) diff = 360 - diff;
      if (diff > 75) return Infinity;
    }
    return Math.max(0, extra);
  }

  // ---------------- membership ----------------
  async function membership(user) {
    const m = await store.getPrimeMember(user.id);
    if (!m) return { member: null };
    return { member: { ...m, auto_approved: m.review_note === 'Auto-approved (demo)' } };
  }

  /**
   * Demo mode: a driver account someone creates (not one of the seeded @demo.ridehail.test drivers) becomes a premium
   * (Prime) driver the first time it opens the app, so it can show the Prime side of Delta in a live demo.
   * Returns the updated driver row, or null when nothing changes.
   */
  async function ensureDemoDriverTier(user) {
    if (!user.driver || user.driver.tier === 'premium') return null;
    if (/@demo\.ridehail\.test$/i.test(user.email ?? '')) return null; // seeded demo drivers keep their roles
    if (!(await demoService?.isEnabled?.())) return null;
    const updated = await store.updateVehicle(user.driver.id, { tier: 'premium' }).catch(() => null); // needs migration 8
    if (updated) user.driver = { ...user.driver, tier: 'premium' };
    return updated;
  }

  async function apply(user, body) {
    if (user.role !== 'passenger') throw new AppError(403, 'PRIME_RIDERS_ONLY', 'Delta Prime is for rider accounts.');
    await hubById(body.home_hub_id);
    const existing = await store.getPrimeMember(user.id);
    const fields = { ...body, interests: body.interests ?? [] };
    if (existing?.status === 'approved') {
      return { member: await store.savePrimeMember(user.id, fields) }; // profile edit, stays approved
    }
    // Demo mode: every new account behaves like a demo account, so any application is approved at once.
    const auto = (cfg.autoApprove && SENIOR.has(body.seniority)) || Boolean(await demoService?.isEnabled?.());
    const saved = await store.savePrimeMember(user.id, {
      ...fields,
      status: auto ? 'approved' : 'pending',
      applied_at: new Date(now()).toISOString(),
      reviewed_at: auto ? new Date(now()).toISOString() : null,
      reviewed_by: null,
      review_note: auto ? 'Auto-approved (demo)' : null,
    });
    return { member: saved };
  }

  // ---------------- search & matching ----------------
  async function candidateTrips(hub, depMs, excludeUserId) {
    const from = new Date(depMs - cfg.windowMin * 60_000).toISOString();
    const trips = (await store.listPrimeTrips({ hub_id: hub.id, status: { in: OPEN_TRIP }, departure_at: { gte: from } }, { limit: 50 }))
      .filter((t) => ms(t.departure_at) <= depMs + cfg.windowMin * 60_000 && ms(t.departure_at) >= now() - 60_000);
    if (!trips.length) return [];
    const bookings = await store.listPrimeBookings({ trip_id: { in: trips.map((t) => t.id) }, status: { in: ACTIVE_BOOKING } });
    return trips.map((t) => ({ trip: t, bookings: bookings.filter((b) => b.trip_id === t.id) }))
      .filter(({ trip, bookings: bs }) => bs.length < trip.seats_total && !bs.some((b) => b.user_id === excludeUserId));
  }

  function scoreTrip(hub, dest, depMs, me, { trip, bookings }, people) {
    const drops = bookings.length ? bookings.map((b) => pt(b.dropoff_latitude, b.dropoff_longitude))
      : [pt(trip.destination_latitude, trip.destination_longitude)];
    const detour = Math.max(...drops.map((d) => detourKm(hub, dest, d)));
    if (detour > cfg.maxDetourKm) return null;
    const minutes = Math.round((ms(trip.departure_at) - depMs) / 60_000);
    const riders = bookings.map((b) => people.get(b.user_id)).filter(Boolean);
    const myInterests = new Set((me.interests ?? []).map((s) => s.toLowerCase()));
    const sharedInterests = [...new Set(riders.flatMap((r) => (r.member?.interests ?? []).filter((i) => myInterests.has(i.toLowerCase()))))];
    const sameIndustry = riders.filter((r) => r.member?.industry?.toLowerCase() === me.industry?.toLowerCase()).length;
    // 70 = same hub, on time, on the way; like-mindedness lifts it towards 99.
    const score = 70 - Math.abs(minutes) * 1.5 - detour * 8 + sameIndustry * 8 + sharedInterests.length * 5 + (bookings.length ? 6 : 0);
    const reasons = [
      minutes === 0 ? 'Leaves at your time' : `Leaves ${Math.abs(minutes)} min ${minutes > 0 ? 'after' : 'before'} your time`,
      detour < 0.5 ? 'Drop-offs right on your way' : `Drop-offs close to your route (+${detour.toFixed(1)} km)`,
      ...(sameIndustry ? [`${sameIndustry === 1 ? 'A co-rider works' : `${sameIndustry} co-riders work`} in ${me.industry}`] : []),
      ...(sharedInterests.length ? [`Shared interests: ${sharedInterests.slice(0, 3).join(', ')}`] : []),
    ];
    return {
      trip_id: trip.id,
      departure_at: trip.departure_at,
      status: trip.status,
      seats_total: trip.seats_total,
      seats_left: trip.seats_total - bookings.length,
      minutes_from_requested: minutes,
      detour_km: Math.round(detour * 10) / 10,
      match_score: Math.max(1, Math.min(99, Math.round(score))), // shown as a percentage
      reasons,
      co_riders: bookings.map((b) => { const p = people.get(b.user_id); return coRider(p?.member, p?.profile, b); }),
      is_demo: trip.is_demo,
    };
  }

  async function search(user, { hub_id, destination, departure_at }) {
    const me = await requireMember(user);
    const hub = await hubById(hub_id);
    const depMs = clamp(ms(departure_at), now(), now() + 7 * 86_400_000);
    const price = await quote(hub, destination);
    const run = async () => {
      const cands = await candidateTrips(hub, depMs, user.id);
      const people = await membersFor(cands.flatMap((c) => c.bookings.map((b) => b.user_id)));
      return cands.map((c) => scoreTrip(hub, destination, depMs, me, c, people)).filter(Boolean)
        .sort((a, b) => b.match_score - a.match_score).slice(0, 5);
    };
    let matches = await run();
    if (matches.length < 2 && await demoService?.isEnabled?.()) {
      await ensureDemoTrips(hub, destination, depMs, user.id).catch((err) => logger.warn?.(`[prime] demo trips: ${err.message}`));
      matches = await run();
    }
    return { hub, quote: price, matches, window_minutes: cfg.windowMin };
  }

  /**
   * DEMO ONLY (demo autopilot on): make sure a search has co-riders to show by creating up to two forming trips
   * from this hub with demo members aboard, heading the same way as the requester.
   */
  async function ensureDemoTrips(hub, dest, depMs, requesterId) {
    const demoMembers = (await store.listPrimeMembers({ status: 'approved' }, 200));
    const profiles = await store.listProfilesByIds(demoMembers.map((m) => m.user_id));
    const demoIds = profiles.filter((p) => cfg.sampleRider.test(p.email ?? '')).map((p) => p.id).filter((id) => id !== requesterId);
    if (!demoIds.length) return;
    const busy = new Set((await store.listPrimeBookings({ user_id: { in: demoIds }, status: { in: ACTIVE_BOOKING } })).map((b) => b.user_id));
    const free = demoIds.filter((id) => !busy.has(id));
    const hubPt = pt(hub.latitude, hub.longitude);
    const place = String(dest.address ?? '').split(',')[0].trim() || 'your office';
    // Leave close to the requested time, so a demo gets its car within a minute or two of joining.
    const plans = [{ offsetMin: 3, riders: 2, along: 0.9 }, { offsetMin: -4, riders: 1, along: 1.08 }];
    for (const plan of plans) {
      const riders = free.splice(0, plan.riders);
      if (!riders.length) break;
      const drop = lerp(hubPt, dest, plan.along); // on the same line as the requester's trip
      const departure = new Date(Math.max(now() + 3 * 60_000, depMs + plan.offsetMin * 60_000)).toISOString();
      const price = await quote(hub, drop);
      const trip = await store.insertPrimeTrip({
        hub_id: hub.id, destination_label: place, destination_latitude: drop.latitude,
        destination_longitude: drop.longitude, departure_at: departure, standard_fare: price.standard_fare,
        seat_price: price.seat_price, is_demo: true, created_by: riders[0],
      });
      for (const id of riders) {
        await store.primeJoinTrip({ tripId: trip.id, userId: id, label: place, latitude: drop.latitude, longitude: drop.longitude, seatPrice: price.seat_price });
      }
    }
  }

  // ---------------- booking ----------------
  async function book(user, { trip_id, hub_id, destination, departure_at }) {
    await requireMember(user);
    const hub = await hubById(hub_id);
    const price = await quote(hub, destination);
    let tripId = trip_id;
    if (!tripId) {
      const depMs = clamp(ms(departure_at), now() + 60_000, now() + 7 * 86_400_000);
      const trip = await store.insertPrimeTrip({
        hub_id: hub.id, destination_label: destination.address, destination_latitude: destination.latitude,
        destination_longitude: destination.longitude, departure_at: new Date(depMs).toISOString(),
        standard_fare: price.standard_fare, seat_price: price.seat_price, created_by: user.id,
      });
      tripId = trip.id;
      try {
        await store.primeJoinTrip({ tripId, userId: user.id, label: destination.address, latitude: destination.latitude, longitude: destination.longitude, seatPrice: price.seat_price });
      } catch (err) {
        await store.updatePrimeTrip(tripId, {}, { status: 'cancelled', cancelled_at: new Date(now()).toISOString() });
        throw err;
      }
    } else {
      const trip = await store.getPrimeTrip(tripId);
      if (!trip || trip.hub_id !== hub.id) throw new AppError(404, 'PRIME_TRIP_NOT_FOUND', 'That Prime ride no longer exists.');
      await store.primeJoinTrip({ tripId, userId: user.id, label: destination.address, latitude: destination.latitude, longitude: destination.longitude, seatPrice: price.seat_price });
    }
    await tick().catch(() => {}); // a ride leaving soon gets its driver right away
    return myRide(user);
  }

  // A seat can be cancelled until the rider boards; the car waiting at the hub ('boarding') counts as arrived.
  const CANCELLABLE_TRIP = [...OPEN_TRIP, 'boarding'];

  async function ownBooking(user, bookingId) {
    const [b] = await store.listPrimeBookings({ id: bookingId, user_id: user.id }, { limit: 1 });
    if (!b) throw new AppError(404, 'PRIME_BOOKING_NOT_FOUND', 'Booking not found.');
    if (b.status !== 'booked') throw new AppError(409, 'PRIME_CANCEL_TOO_LATE', 'This ride has already started.');
    const trip = await store.getPrimeTrip(b.trip_id);
    if (!CANCELLABLE_TRIP.includes(trip.status)) throw new AppError(409, 'PRIME_CANCEL_TOO_LATE', 'This ride has already started.');
    return { b, trip };
  }

  /** Fee if this seat were cancelled now: car at the hub, or chauffeur already `freeKm`+ from where they were assigned. */
  async function quoteSeat(trip, b) {
    let drivenKm = 0;
    if (trip.status === 'confirmed' && trip.driver_id && trip.driver_start_latitude != null) {
      const loc = await store.getDriverLocationRow(trip.driver_id).catch(() => null);
      if (loc) drivenKm = km(pt(trip.driver_start_latitude, trip.driver_start_longitude), pt(loc.latitude, loc.longitude));
    }
    return cancellationQuote({ price: b.seat_price, arrived: trip.status === 'boarding', drivenKm }, cancellation);
  }

  async function cancellationQuoteFor(user, bookingId) {
    const { b, trip } = await ownBooking(user, bookingId);
    return { ...(await quoteSeat(trip, b)), price: Number(b.seat_price), currency: 'INR' };
  }

  async function cancel(user, bookingId) {
    const { b, trip } = await ownBooking(user, bookingId);
    const { fee } = await quoteSeat(trip, b);
    const at = new Date(now()).toISOString();
    const done = { status: 'cancelled', cancelled_at: at };
    // Databases without migration 9 have no fee column: cancel without recording a fee rather than fail.
    await store.updatePrimeBookings({ id: b.id, status: 'booked' }, fee ? { ...done, cancellation_fee: fee } : done)
      .catch((err) => { if (fee && err.code === 'MIGRATION_REQUIRED') return store.updatePrimeBookings({ id: b.id, status: 'booked' }, done); throw err; });
    const left = await store.listPrimeBookings({ trip_id: trip.id, status: { in: ACTIVE_BOOKING } });
    if (!left.length) {
      await store.updatePrimeTrip(trip.id, { status: { in: CANCELLABLE_TRIP } }, { status: 'cancelled', cancelled_at: at });
      if (trip.driver_id) await parkIfAutopilot(trip.driver_id);
    }
    return { cancelled: true, cancellation_fee: fee, currency: 'INR' };
  }

  // ---------------- views ----------------
  async function tripView(trip, viewer) {
    const [hub, bookings] = await Promise.all([hubById(trip.hub_id), store.listPrimeBookings({ trip_id: trip.id, status: { in: ['booked', 'onboard', 'dropped'] } })]);
    const people = await membersFor(bookings.map((b) => b.user_id));
    const hubPt = pt(hub.latitude, hub.longitude);
    const stops = [...bookings].sort((a, b) => km(hubPt, pt(a.dropoff_latitude, a.dropoff_longitude)) - km(hubPt, pt(b.dropoff_latitude, b.dropoff_longitude)));
    let driver = null;
    if (trip.driver_id && LIVE_TRIP.concat('completed').includes(trip.status)) {
      const [d, loc] = await Promise.all([store.getDriverById(trip.driver_id), store.getDriverLocationRow(trip.driver_id)]);
      const [p] = d ? await store.listProfilesByIds([d.profile_id]) : [];
      const contact = ['boarding', 'in_progress'].includes(trip.status);
      driver = d && {
        name: p?.full_name, vehicle_model: d.vehicle_model, vehicle_registration: d.vehicle_registration,
        phone: contact ? p?.phone : null,
        location: LIVE_TRIP.includes(trip.status) && loc ? { latitude: loc.latitude, longitude: loc.longitude, updated_at: loc.updated_at } : null,
      };
    }
    const isDriver = viewer.role === 'driver';
    return {
      id: trip.id, status: trip.status, departure_at: trip.departure_at, seats_total: trip.seats_total,
      hub: { id: hub.id, name: hub.name, area: hub.area, latitude: hub.latitude, longitude: hub.longitude },
      confirmed_at: trip.confirmed_at, boarded_at: trip.boarded_at, started_at: trip.started_at, completed_at: trip.completed_at,
      cancelled_at: trip.cancelled_at, is_demo: trip.is_demo, driver,
      stops: stops.map((b, i) => {
        const p = people.get(b.user_id);
        const base = { order: i + 1, booking_id: b.id, status: b.status, dropoff: { label: b.dropoff_label, latitude: b.dropoff_latitude, longitude: b.dropoff_longitude }, dropped_at: b.dropped_at };
        // The chauffeur learns only that a PIN is needed, never the PIN itself.
        if (isDriver) return { ...base, pin_required: b.board_pin != null, rider: { name: p?.profile?.full_name, phone: ['confirmed', 'boarding', 'in_progress'].includes(trip.status) ? p?.profile?.phone : null } };
        return { ...base, mine: b.user_id === viewer.id, rider: coRider(p?.member, p?.profile, b) };
      }),
    };
  }

  async function myRide(user) {
    const bookings = await store.listPrimeBookings({ user_id: user.id, status: { in: ['booked', 'onboard', 'dropped'] } }, { order: ['created_at', 'desc'], limit: 5 });
    for (const b of bookings) {
      const trip = await store.getPrimeTrip(b.trip_id);
      const recent = trip.status !== 'completed' || now() - ms(trip.completed_at) < 30 * 60_000;
      if (trip.status !== 'cancelled' && recent) {
        // The boarding PIN goes to this rider only, while they still have to board.
        const showPin = b.status === 'booked' && ['confirmed', 'boarding'].includes(trip.status);
        return {
          booking: { id: b.id, status: b.status, seat_price: Number(b.seat_price), dropoff_label: b.dropoff_label, board_pin: showPin ? (b.board_pin ?? null) : null },
          trip: await tripView(trip, user),
        };
      }
    }
    return { booking: null, trip: null };
  }

  // ---------------- live trip links (trusted contacts follow one rider's seat) ----------------
  /** The rider's own seat, shareable once a chauffeur is assigned and until they're dropped. */
  async function shareableBooking(user, bookingId) {
    const [b] = await store.listPrimeBookings({ id: bookingId, user_id: user.id }, { limit: 1 });
    if (!b) throw new AppError(404, 'PRIME_BOOKING_NOT_FOUND', 'Booking not found.');
    const trip = await store.getPrimeTrip(b.trip_id);
    if (!ACTIVE_BOOKING.includes(b.status) || !LIVE_TRIP.includes(trip?.status)) {
      throw new AppError(409, 'SHARE_UNAVAILABLE', 'You can share your Prime ride once your chauffeur is on the way.');
    }
    return b;
  }

  /**
   * What someone holding the rider's link sees, in the same shape as a shared regular ride: the hub is the pickup,
   * the rider's own drop-off is the destination. No co-rider names, no phone numbers; the live position only
   * until this rider is dropped.
   */
  async function sharedSeatView(bookingId) {
    const [b] = await store.listPrimeBookings({ id: bookingId }, { limit: 1 });
    const trip = b && await store.getPrimeTrip(b.trip_id);
    if (!trip) return null;
    const [hub, [profile], seats] = await Promise.all([
      hubById(trip.hub_id), store.listProfilesByIds([b.user_id]),
      store.listPrimeBookings({ trip_id: trip.id, status: { in: ['booked', 'onboard', 'dropped'] } }),
    ]);
    const status = b.status === 'cancelled' || trip.status === 'cancelled' ? 'cancelled'
      : b.status === 'dropped' || trip.status === 'completed' ? 'completed'
        : b.status === 'onboard' ? 'in_progress'
          : LIVE_TRIP.includes(trip.status) ? 'accepted' : 'requested';
    const live = ['accepted', 'in_progress'].includes(status);
    let driver = null;
    if (trip.driver_id) {
      const [d, loc] = await Promise.all([store.getDriverById(trip.driver_id), store.getDriverLocationRow(trip.driver_id).catch(() => null)]);
      const [p] = d ? await store.listProfilesByIds([d.profile_id]) : [];
      driver = d && {
        name: p?.full_name, vehicle_model: d.vehicle_model, vehicle_registration: d.vehicle_registration, is_verified: Boolean(d.is_verified),
        location: live && loc ? { latitude: loc.latitude, longitude: loc.longitude, updated_at: loc.updated_at } : null,
      };
    }
    // Drops still ahead of this rider (closest to the hub first, as the chauffeur drives them).
    const hubPt = pt(hub.latitude, hub.longitude);
    const myKm = km(hubPt, pt(b.dropoff_latitude, b.dropoff_longitude));
    const stopsBefore = status === 'in_progress'
      ? seats.filter((s) => s.id !== b.id && s.status === 'onboard' && km(hubPt, pt(s.dropoff_latitude, s.dropoff_longitude)) < myKm).length : 0;
    return {
      status, passenger_name: profile?.full_name, driver,
      pickup: { address: `${hub.name}, ${hub.area}`, latitude: hub.latitude, longitude: hub.longitude },
      destination: { address: b.dropoff_label, latitude: b.dropoff_latitude, longitude: b.dropoff_longitude },
      target: status === 'accepted' ? { kind: 'pickup', latitude: hub.latitude, longitude: hub.longitude } : { kind: 'destination', latitude: b.dropoff_latitude, longitude: b.dropoff_longitude },
      stops_before: stopsBefore,
      accepted_at: trip.confirmed_at, arrived_at: trip.status === 'boarding' || b.status !== 'booked' ? (trip.boarded_at ?? null) : null,
      started_at: b.status === 'booked' ? null : trip.started_at, completed_at: b.dropped_at ?? trip.completed_at ?? null, cancelled_at: b.cancelled_at ?? trip.cancelled_at ?? null,
    };
  }

  async function history(user) {
    const bookings = await store.listPrimeBookings({ user_id: user.id }, { order: ['created_at', 'desc'], limit: 30 });
    const trips = bookings.length ? await store.listPrimeTrips({ id: { in: bookings.map((b) => b.trip_id) } }) : [];
    const hubs = await store.listPrimeHubs();
    return {
      rides: bookings.map((b) => {
        const t = trips.find((x) => x.id === b.trip_id);
        return { booking_id: b.id, status: b.status, trip_status: t?.status, seat_price: Number(b.seat_price), dropoff_label: b.dropoff_label, departure_at: t?.departure_at, hub: hubs.find((h) => h.id === t?.hub_id)?.name };
      }),
    };
  }

  // ---------------- drivers ----------------
  function requirePremium(driver) {
    if (driver?.tier !== 'premium') throw new AppError(403, 'PRIME_PREMIUM_DRIVERS_ONLY', 'Prime trips are for premium-tier drivers.');
  }
  async function driverTrip(user) {
    requirePremium(user.driver);
    const [trip] = await store.listPrimeTrips({ driver_id: user.driver.id, status: { in: LIVE_TRIP } }, { limit: 1 });
    return { trip: trip ? await tripView(trip, user) : null };
  }
  async function driverAction(user, tripId, action, bookingId, pin) {
    requirePremium(user.driver);
    const trip = await store.getPrimeTrip(tripId);
    if (!trip || trip.driver_id !== user.driver.id) throw new AppError(404, 'PRIME_TRIP_NOT_FOUND', 'That Prime ride no longer exists.');
    if (action === 'board') await boardWithPin(trip, bookingId, pin);
    else await advanceTrip(trip, action, bookingId, { byChauffeur: true });
    return { trip: await tripView(await store.getPrimeTrip(tripId), user) };
  }

  /** At the hub: the chauffeur checks a rider in with the 4-digit PIN from that rider's app. */
  async function boardWithPin(trip, bookingId, pin) {
    if (trip.status !== 'boarding') throw new AppError(409, 'INVALID_TRANSITION', 'Riders board once you’ve arrived at the hub.');
    const [b] = await store.listPrimeBookings({ id: bookingId, trip_id: trip.id }, { limit: 1 });
    if (!b) throw new AppError(404, 'PRIME_BOOKING_NOT_FOUND', 'That rider isn’t on this ride.');
    if (b.status === 'onboard') return; // already checked in
    if (b.status !== 'booked') throw new AppError(409, 'INVALID_TRANSITION', 'That rider can’t board now.');
    if (b.board_pin == null) { await store.updatePrimeBookings({ id: b.id, status: 'booked' }, { status: 'onboard' }); return; } // no PINs yet (migration 10)
    if ((b.board_pin_attempts ?? 0) >= 10) throw new AppError(429, 'RIDE_PIN_LOCKED', 'Too many wrong PINs for this rider. Contact support.');
    if (pin !== b.board_pin) {
      await store.updatePrimeBookings({ id: b.id }, { board_pin_attempts: (b.board_pin_attempts ?? 0) + 1 });
      throw new AppError(422, 'RIDE_PIN_INCORRECT', 'That PIN doesn’t match. Ask the rider to read the PIN shown in their app.');
    }
    await store.updatePrimeBookings({ id: b.id, status: 'booked' }, { status: 'onboard' });
  }

  /** The one place trip steps happen (real drivers and autopilot both use it). Conditional updates make it race-safe. */
  async function advanceTrip(trip, action, bookingId, { byChauffeur = false } = {}) {
    const at = new Date(now()).toISOString();
    const bad = () => { throw new AppError(409, 'INVALID_TRANSITION', 'That step isn’t possible right now.'); };
    if (action === 'arrive') {
      if (!(await store.updatePrimeTrip(trip.id, { status: 'confirmed' }, { status: 'boarding', boarded_at: at }))) bad();
    } else if (action === 'start') {
      const seats = await store.listPrimeBookings({ trip_id: trip.id, status: { in: ACTIVE_BOOKING } });
      const pinsInUse = seats.some((b) => b.board_pin != null);
      if (byChauffeur && pinsInUse) {
        // A chauffeur leaves with the riders they checked in by PIN; anyone who didn't show is a no-show (car was there).
        if (!seats.some((b) => b.status === 'onboard')) {
          throw new AppError(409, 'PRIME_NO_RIDER_BOARDED', 'Check in at least one rider with their PIN before starting.');
        }
        if (trip.status !== 'boarding') bad();
        for (const b of seats.filter((x) => x.status === 'booked')) {
          const { fee } = cancellationQuote({ price: b.seat_price, arrived: true, drivenKm: 0 }, cancellation);
          await store.updatePrimeBookings({ id: b.id, status: 'booked' }, { status: 'cancelled', cancelled_at: at, cancellation_fee: fee })
            .catch(() => store.updatePrimeBookings({ id: b.id, status: 'booked' }, { status: 'cancelled', cancelled_at: at }));
        }
      }
      if (!(await store.updatePrimeTrip(trip.id, { status: 'boarding' }, { status: 'in_progress', started_at: at }))) bad();
      // Demo autopilot (and databases without PINs): everyone still waiting boards now.
      await store.updatePrimeBookings({ trip_id: trip.id, status: 'booked' }, { status: 'onboard' });
    } else if (action === 'drop') {
      if (trip.status !== 'in_progress') bad();
      const [b] = await store.updatePrimeBookings({ id: bookingId, trip_id: trip.id, status: 'onboard' }, { status: 'dropped', dropped_at: at });
      if (!b) bad();
      const aboard = await store.listPrimeBookings({ trip_id: trip.id, status: 'onboard' });
      if (!aboard.length) await finish(trip, at);
    } else if (action === 'complete') {
      if (trip.status !== 'in_progress') bad();
      await store.updatePrimeBookings({ trip_id: trip.id, status: 'onboard' }, { status: 'dropped', dropped_at: at });
      await finish(trip, at);
    } else bad();
  }
  async function finish(trip, at) {
    await store.updatePrimeTrip(trip.id, { status: 'in_progress' }, { status: 'completed', completed_at: at });
    await parkIfAutopilot(trip.driver_id);
  }

  // ---------------- assignment + demo autopilot ----------------
  let autopilot = null; // cached [{ id, profile_id }]
  async function autopilotDrivers() {
    if (autopilot) return autopilot;
    const profiles = await store.listProfilesByEmails(cfg.autopilotEmails);
    const list = profiles.length ? (await store.listDriversByProfileIds(profiles.map((p) => p.id))).filter((d) => d.tier === 'premium') : [];
    if (list.length) autopilot = list; // never cache "none yet": the demo accounts may be created later
    return list;
  }
  async function parkIfAutopilot(driverId) {
    if ((await autopilotDrivers()).some((d) => d.id === driverId)) await store.setDriverOnline(driverId, false).catch(() => {});
  }
  const bearingFor = (id) => [...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;

  /** `demoOnly`: skip real chauffeurs (an early demo assignment must never pull a real driver ahead of schedule). */
  async function pickDriver(hub, { demoOnly = false } = {}) {
    const busyPrime = new Set((await store.listPrimeTrips({ status: { in: LIVE_TRIP } }, { limit: 200 })).map((t) => t.driver_id));
    const auto = await autopilotDrivers();
    const premium = demoOnly ? [] : (await store.listDriversWhere({ tier: 'premium', is_online: true }))
      .filter((d) => !busyPrime.has(d.id) && !auto.some((a) => a.id === d.id));
    const locs = await store.listDriverLocations(premium.map((d) => d.id));
    const hubPt = pt(hub.latitude, hub.longitude);
    const real = [];
    for (const d of premium) {
      if (await store.getActiveRideForDriver(d.id)) continue; // busy on a regular ride
      const l = locs.find((x) => x.driver_id === d.id);
      real.push({ d, dist: l ? km(hubPt, pt(l.latitude, l.longitude)) : 99 });
    }
    real.sort((a, b) => a.dist - b.dist);
    if (real.length) return { driver: real[0].d, autopilot: false };
    if (!(await demoService?.isEnabled?.())) return null;
    const free = auto.find((d) => !busyPrime.has(d.id));
    return free ? { driver: free, autopilot: true } : null;
  }

  async function driveAutopilot(trip, t) {
    const hub = await hubById(trip.hub_id);
    const hubPt = pt(hub.latitude, hub.longitude);
    const move = (p) => store.upsertDriverLocation(trip.driver_id, p.latitude, p.longitude);
    if (trip.status === 'confirmed') {
      const start = offsetKm(hubPt, 1.2, bearingFor(trip.id));
      const f = (t - ms(trip.confirmed_at)) / cfg.demoPace.toHubMs;
      if (f >= 1) { await move(hubPt); await advanceTrip(trip, 'arrive'); } else await move(lerp(start, hubPt, Math.max(0, f)));
    } else if (trip.status === 'boarding') {
      if (t - ms(trip.boarded_at) >= cfg.demoPace.boardMs) await advanceTrip(trip, 'start');
    } else if (trip.status === 'in_progress') {
      const stops = (await store.listPrimeBookings({ trip_id: trip.id, status: { in: ['onboard', 'dropped'] } }))
        .sort((a, b) => km(hubPt, pt(a.dropoff_latitude, a.dropoff_longitude)) - km(hubPt, pt(b.dropoff_latitude, b.dropoff_longitude)));
      if (!stops.length) { await advanceTrip({ ...trip }, 'complete'); return; }
      const path = [hubPt, ...stops.map((b) => pt(b.dropoff_latitude, b.dropoff_longitude))];
      const legs = path.slice(1).map((p, i) => km(path[i], p));
      const total = legs.reduce((a, b) => a + b, 0) || 0.01;
      const dur = clamp(total * cfg.demoPace.perKmMs, cfg.demoPace.minTripMs, cfg.demoPace.maxTripMs);
      let along = clamp((t - ms(trip.started_at)) / dur, 0, 1) * total;
      let i = 0;
      while (i < legs.length - 1 && along > legs[i]) { along -= legs[i]; i += 1; }
      await move(lerp(path[i], path[i + 1], legs[i] ? clamp(along / legs[i], 0, 1) : 1));
      // Drop everyone whose stop the car has passed.
      for (let s = 0; s < stops.length; s += 1) {
        const passed = s < i || (s === i && along >= legs[i] - 1e-6);
        if (passed && stops[s].status === 'onboard') {
          const fresh = await store.getPrimeTrip(trip.id);
          if (fresh.status === 'in_progress') await advanceTrip(fresh, 'drop', stops[s].id).catch(() => {});
        }
      }
    }
  }

  /** Housekeeping step: expire stale trips, assign drivers, drive autopilot trips. Safe to run often and concurrently. */
  async function tick() {
    const t = now();
    const at = new Date(t).toISOString();
    const open = await store.listPrimeTrips({ status: { in: OPEN_TRIP } }, { limit: 200 });
    // Demo mode: a ride with a real member gets its demo car straight away instead of 10 minutes before departure.
    const demo = Boolean(await demoService?.isEnabled?.());
    for (const trip of open) {
      const active = await store.listPrimeBookings({ trip_id: trip.id, status: { in: ACTIVE_BOOKING } });
      const stale = trip.status === 'forming' && t > ms(trip.departure_at) + 15 * 60_000;
      if (!active.length || stale) {
        await store.updatePrimeBookings({ trip_id: trip.id, status: 'booked' }, { status: 'cancelled', cancelled_at: at });
        await store.updatePrimeTrip(trip.id, { status: { in: OPEN_TRIP } }, { status: 'cancelled', cancelled_at: at });
        continue;
      }
      const due = t >= ms(trip.departure_at) - cfg.assignLeadMin * 60_000;
      if (trip.status === 'forming' && (due || demo)) {
        // Demo sample rides only get a car once a real member has joined; otherwise they quietly expire.
        if (trip.is_demo) {
          const riders = await store.listProfilesByIds(active.map((b) => b.user_id));
          if (riders.every((p) => cfg.sampleRider.test(p.email ?? ''))) {
            if (t > ms(trip.departure_at) + 60_000) {
              await store.updatePrimeBookings({ trip_id: trip.id, status: 'booked' }, { status: 'cancelled', cancelled_at: at });
              await store.updatePrimeTrip(trip.id, { status: 'forming' }, { status: 'cancelled', cancelled_at: at });
            }
            continue;
          }
        }
        const hub = await hubById(trip.hub_id);
        const pick = await pickDriver(hub, { demoOnly: !due }); // early (demo) assignment only ever uses demo cars
        if (!pick) continue;
        const assigned = await store.updatePrimeTrip(trip.id, { status: 'forming', driver_id: { is: null } },
          // An early demo assignment leaves now, so the times shown match what happens.
          { status: 'confirmed', driver_id: pick.driver.id, confirmed_at: at, ...(due ? {} : { departure_at: at }) }).catch(() => null); // unique index guards double-assigning a driver
        if (assigned && pick.autopilot) {
          const start = offsetKm(pt(hub.latitude, hub.longitude), 1.2, bearingFor(trip.id));
          await store.setDriverOnline(pick.driver.id, true);
          await store.upsertDriverLocation(pick.driver.id, start.latitude, start.longitude);
        }
        if (assigned) {
          // Remember where the chauffeur set off from (cancellation fee after 1.5 km). Skipped on databases without migration 9.
          const loc = await store.getDriverLocationRow(pick.driver.id).catch(() => null);
          if (loc) {
            await store.updatePrimeTrip(trip.id, { driver_id: pick.driver.id },
              { driver_start_latitude: loc.latitude, driver_start_longitude: loc.longitude }).catch(() => {});
          }
        }
      }
    }
    if (demo) {
      const auto = await autopilotDrivers();
      if (auto.length) {
        const live = await store.listPrimeTrips({ driver_id: { in: auto.map((d) => d.id) }, status: { in: LIVE_TRIP } }, { limit: 20 });
        for (const trip of live) await driveAutopilot(trip, t).catch((err) => logger.warn?.(`[prime] autopilot: ${err.message}`));
      }
    }
  }

  // ---------------- admin ----------------
  async function adminMembers(status) {
    const rows = await store.listPrimeMembers(status && status !== 'all' ? { status } : {}, 200);
    const profiles = await store.listProfilesByIds(rows.map((r) => r.user_id));
    const hubs = await store.listPrimeHubs();
    return {
      members: rows.map((m) => {
        const p = profiles.find((x) => x.id === m.user_id);
        return { ...m, name: p?.full_name, email: p?.email, phone: p?.phone, home_hub: hubs.find((h) => h.id === m.home_hub_id)?.name ?? null };
      }),
    };
  }
  async function adminReview(adminUser, userId, decision, note) {
    const m = await store.getPrimeMember(userId);
    if (!m) throw new AppError(404, 'PRIME_MEMBER_NOT_FOUND', 'Application not found.');
    const saved = await store.savePrimeMember(userId, {
      status: decision === 'approve' ? 'approved' : 'rejected', reviewed_at: new Date(now()).toISOString(),
      reviewed_by: adminUser.id, review_note: note || null,
    });
    return { member: saved };
  }
  async function adminTrips() {
    const trips = await store.listPrimeTrips({}, { order: ['departure_at', 'desc'], limit: 60 });
    const bookings = trips.length ? await store.listPrimeBookings({ trip_id: { in: trips.map((t) => t.id) }, status: { in: ['booked', 'onboard', 'dropped'] } }) : [];
    const hubs = await store.listPrimeHubs();
    return {
      trips: trips.map((t) => {
        const bs = bookings.filter((b) => b.trip_id === t.id);
        return { id: t.id, status: t.status, departure_at: t.departure_at, hub: hubs.find((h) => h.id === t.hub_id)?.name, seats_taken: bs.length, seats_total: t.seats_total, revenue: Math.round(bs.reduce((a, b) => a + Number(b.seat_price), 0)), is_demo: t.is_demo, driver_assigned: Boolean(t.driver_id) };
      }),
    };
  }

  return {
    config: cfg, hubs: async () => ({ hubs: await store.listPrimeHubs() }), membership, apply, ensureDemoDriverTier, search, book, cancel, cancellationQuoteFor, myRide, history,
    driverTrip, driverAction, tick, adminMembers, adminReview, adminTrips, quote, shareableBooking, sharedSeatView,
  };
}
