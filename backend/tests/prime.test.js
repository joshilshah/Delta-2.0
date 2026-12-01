// Delta Prime: membership, pricing, matching, atomic seats, assignment, trip steps, privacy, demo autopilot.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, createUser, placeDriver } from './helpers/db.js';
import { createPgStore } from './helpers/pgStore.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';

const config = loadConfig({ PRIME_AUTO_APPROVE: 'on', DEMO_AUTOPILOT: 'on', DEMO_AUTOPILOT_EMAILS: 'none@x.test' });
const quiet = { error() {}, warn() {}, log() {} };
let db, server, base, prime, demo, clock;
const HUB = 'raheja-residency'; // Koramangala, 12.9279 / 77.6271
const ITPL = { address: 'Embassy Golf Links, Domlur', latitude: 12.9563, longitude: 77.6474 };   // ~3.8 km north-east
const ITPL_GATE = { address: 'Domlur Layout', latitude: 12.9506, longitude: 77.6433 };            // on the way there
const HEBBAL = { address: 'Electronic City', latitude: 12.8452, longitude: 77.6602 };              // opposite direction
const inMin = (m) => new Date(Date.now() + m * 60_000).toISOString();

const call = async (method, path, user, body) => {
  const res = await fetch(base + path, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.id}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};
const application = (over = {}) => ({
  designation: 'Chief Technology Officer', seniority: 'cxo', company: 'Finstack', industry: 'Fintech',
  home_hub_id: HUB, interests: ['AI', 'Cricket'], consent: true, ...over,
});
async function member(over) {
  const u = await createUser(db);
  const r = await call('POST', '/api/prime/membership', u, application(over));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return u;
}
const search = (u, destination, minutes = 30) => call('POST', '/api/prime/search', u, { hub_id: HUB, destination, departure_at: inMin(minutes) });
const book = (u, destination, minutes = 30, trip_id) => call('POST', '/api/prime/bookings', u, { hub_id: HUB, destination, departure_at: inMin(minutes), ...(trip_id ? { trip_id } : {}) });

describe('Delta Prime', () => {
  before(async () => {
    db = await createTestDb();
    const built = createApp({
      config, store: createPgStore(db), logger: quiet, demoClock: () => clock, verifyToken: async (t) => ({ id: t }),
      routeService: { async getRoute() { return { distanceKm: 8, durationMinutes: 20, source: 'test' }; } },
    });
    prime = built.primeService;
    demo = built.demoService;
    server = built.app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());
  beforeEach(async () => {
    clock = Date.now();
    await db.exec('truncate public.prime_bookings, public.prime_trips cascade');
    await db.exec(`update public.drivers set is_online = false`);
  });

  test('membership: riders only, consent required; demo mode approves anyone, otherwise only senior roles', async () => {
    const drv = await createUser(db, { role: 'driver', email: 'driver9@demo.ridehail.test' });
    assert.equal((await call('POST', '/api/prime/membership', drv, application())).status, 403);
    const u = await createUser(db);
    assert.equal((await call('POST', '/api/prime/membership', u, application({ consent: false }))).status, 400);
    assert.equal((await call('POST', '/api/prime/membership', u, application({ home_hub_id: 'nowhere' }))).status, 404);
    assert.equal((await call('POST', '/api/prime/membership', u, application({ linkedin_url: 'https://evil.example/x' }))).status, 400);
    const ok = await call('POST', '/api/prime/membership', u, application());
    assert.equal(ok.body.member.status, 'approved');
    // Demo mode: any new account is a demo account, so a junior applicant is approved too.
    const demoJunior = await createUser(db);
    assert.equal((await call('POST', '/api/prime/membership', demoJunior, application({ seniority: 'senior_manager' }))).body.member.status, 'approved');

    // Demo mode off: junior applicants wait for an admin.
    await demo.setEnabled(false, u.id);
    try {
      const junior = await createUser(db);
      assert.equal((await call('POST', '/api/prime/membership', junior, application({ seniority: 'senior_manager' }))).body.member.status, 'pending');
      assert.equal((await search(junior, ITPL)).body.error.code, 'PRIME_MEMBERSHIP_REQUIRED');
      const { rows: [m] } = await db.query('select status from public.prime_members where user_id=$1', [junior.id]);
      assert.equal(m.status, 'pending');
    } finally {
      await demo.setEnabled(true, u.id);
    }
  });

  test('demo mode: a new driver account becomes a Prime (premium) driver; seeded demo drivers and demo-off stay standard', async () => {
    const fresh = await createUser(db, { role: 'driver', vehicle: 'Toyota Camry' });
    const me = (await call('GET', '/api/me', fresh)).body;
    assert.equal(me.driver.tier, 'premium');
    assert.equal((await call('GET', '/api/prime/driver/trip', fresh)).status, 200, 'can open the Prime driver card');

    const seeded = await createUser(db, { role: 'driver', email: 'driver8@demo.ridehail.test' });
    assert.equal((await call('GET', '/api/me', seeded)).body.driver.tier, 'standard', 'seeded demo drivers keep their roles');

    await demo.setEnabled(false, fresh.id);
    try {
      const later = await createUser(db, { role: 'driver' });
      assert.equal((await call('GET', '/api/me', later)).body.driver.tier, 'standard', 'outside demo mode, drivers start standard');
    } finally {
      await demo.setEnabled(true, fresh.id);
    }
  });

  test('pricing: a seat costs about a regular solo cab; a private premium car costs far more; driver earns every seat', async () => {
    const u = await member();
    const { quote } = (await search(u, ITPL)).body;
    // test route: 8 km, 20 min -> regular fare 40 + 96 + 40 = 176
    assert.deepEqual([quote.standard_fare, quote.seat_price, quote.private_premium_fare, quote.driver_earns_full_car], [176, 211, 440, 633]);
  });

  test('matching: same hub, nearby time, on-the-way drop-offs, ranked with like-minded reasons; opposite direction excluded', async () => {
    const a = await member({ designation: 'VP Engineering', seniority: 'vp', interests: ['Cricket', 'Startups'] });
    const created = await book(a, ITPL, 30);
    assert.equal(created.status, 201);
    const tripId = created.body.trip.id;

    const b = await member({ interests: ['Cricket'] });
    const found = (await search(b, ITPL_GATE, 38)).body.matches;
    const m = found.find((x) => x.trip_id === tripId);
    assert.ok(m, 'on-the-way trip is offered');
    assert.equal(m.seats_left, 2);
    assert.equal(m.co_riders[0].designation, 'VP Engineering');
    assert.equal(m.co_riders[0].company, 'Finstack');
    assert.equal(m.co_riders[0].phone, undefined, 'no phone numbers for co-riders');
    assert.ok(m.reasons.some((r) => /Fintech/.test(r)), 'same industry called out');
    assert.ok(m.reasons.some((r) => /Cricket/.test(r)), 'shared interest called out');

    const c = await member();
    assert.ok(!(await search(c, HEBBAL, 30)).body.matches.some((x) => x.trip_id === tripId), 'opposite direction is not offered');
    assert.ok(!(await search(c, ITPL, 75)).body.matches.some((x) => x.trip_id === tripId), 'outside the time window is not offered');
  });

  test('seats: max 3, the last seat is taken atomically, one live seat per member', async () => {
    const a = await member();
    const tripId = (await book(a, ITPL)).body.trip.id;
    const [b, c, d] = await Promise.all([member(), member(), member()]);
    assert.equal((await book(b, ITPL_GATE, 30, tripId)).status, 201);
    const race = await Promise.all([book(c, ITPL, 30, tripId), book(d, ITPL, 30, tripId)]);
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
    assert.ok(race.some((r) => r.body.error?.code === 'PRIME_TRIP_FULL'));
    const { rows: [n] } = await db.query(`select count(*)::int n from public.prime_bookings where trip_id=$1 and status='booked'`, [tripId]);
    assert.equal(n.n, 3);
    assert.equal((await book(a, ITPL_GATE, 90)).body.error.code, 'PRIME_ALREADY_BOOKED');
  });

  test('a premium driver is assigned before departure and runs the trip: arrive, start, drop each rider, complete', async () => {
    const a = await member();
    const b = await member();
    const tripId = (await book(a, ITPL, 8)).body.trip.id; // leaves within the assignment lead time
    await book(b, ITPL_GATE, 8, tripId);
    const regular = await createUser(db, { role: 'driver' });
    await placeDriver(db, regular.driverId, { lat: 12.93, lng: 77.628 });
    const pro = await createUser(db, { role: 'driver', vehicle: 'Mercedes-Benz E-Class' });
    await db.query(`update public.drivers set tier='premium' where id=$1`, [pro.driverId]);
    await placeDriver(db, pro.driverId, { lat: 12.935, lng: 77.63 });
    await prime.tick();

    let ride = (await call('GET', '/api/prime/ride', a)).body;
    assert.equal(ride.trip.status, 'confirmed');
    assert.equal(ride.trip.driver.vehicle_model, 'Mercedes-Benz E-Class');
    assert.equal(ride.trip.driver.phone, null, 'driver phone only once boarding');
    assert.equal((await call('GET', '/api/prime/driver/trip', regular)).status, 403, 'regular drivers cannot run Prime trips');

    const view = (await call('GET', '/api/prime/driver/trip', pro)).body.trip;
    assert.equal(view.stops.length, 2);
    assert.ok(view.stops.every((s) => s.rider.phone), 'driver sees riders’ phones once assigned');
    assert.equal((await call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, { action: 'start' })).status, 409, 'cannot start before arriving');
    await call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, { action: 'arrive' });
    ride = (await call('GET', '/api/prime/ride', a)).body;
    assert.equal(ride.trip.status, 'boarding');
    assert.ok(ride.trip.driver.phone);
    const atHub = (await call('GET', `/api/prime/bookings/${ride.booking.id}/cancellation`, a)).body.cancellation;
    assert.deepEqual([atHub.fee, atHub.reason], [42, 'arrived'], 'cancelling with the car at the hub costs 20% of the ₹211 seat');

    // Boarding: each rider shows their own PIN; the chauffeur checks them in, then starts.
    const pinA = ride.booking.board_pin;
    const pinB = (await call('GET', '/api/prime/ride', b)).body.booking.board_pin;
    assert.match(pinA, /^\d{4}$/);
    const atHubView = (await call('GET', '/api/prime/driver/trip', pro)).body.trip;
    assert.ok(atHubView.stops.every((s) => s.pin_required && s.board_pin === undefined), 'the chauffeur never sees PINs');
    assert.ok(!JSON.stringify(ride.trip.stops).includes(pinB), 'riders never see each other’s PINs');
    for (const s of atHubView.stops) {
      const pin = s.booking_id === ride.booking.id ? pinA : pinB;
      assert.equal((await call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, { action: 'board', booking_id: s.booking_id, pin })).status, 200);
    }
    await call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, { action: 'start' });
    const [first, second] = (await call('GET', '/api/prime/driver/trip', pro)).body.trip.stops;
    assert.equal(first.status, 'onboard');
    await call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, { action: 'drop', booking_id: first.booking_id });
    assert.equal((await call('GET', '/api/prime/ride', a)).body.trip.status, 'in_progress');
    await call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, { action: 'drop', booking_id: second.booking_id });
    ride = (await call('GET', '/api/prime/ride', b)).body;
    assert.equal(ride.trip.status, 'completed');
    assert.ok(ride.trip.stops.every((s) => s.status === 'dropped'));
    assert.ok(!JSON.stringify(ride.trip.stops).includes('@'), 'co-rider emails never shared');
  });

  test('live trip link: a rider shares their own seat; contacts see the car until that rider is dropped, nothing private', async () => {
    const a = await member();
    const b = await member();
    const pub = (token) => fetch(`${base}/api/public/share/${token}`).then(async (r) => ({ status: r.status, body: await r.json() }));
    const tripId = (await book(a, ITPL, 8)).body.trip.id;
    await book(b, ITPL_GATE, 8, tripId);
    const mineA = (await call('GET', '/api/prime/ride', a)).body.booking.id;
    assert.equal((await call('POST', `/api/prime/bookings/${mineA}/shares`, a)).body.error.code, 'SHARE_UNAVAILABLE', 'no link before a chauffeur is assigned');
    const pro = await createUser(db, { role: 'driver', name: 'Ravi Kumar', vehicle: 'BMW 5 Series' });
    await db.query(`update public.drivers set tier='premium' where id=$1`, [pro.driverId]);
    await placeDriver(db, pro.driverId, { lat: 12.935, lng: 77.63 });
    await prime.tick();

    assert.equal((await call('POST', `/api/prime/bookings/${mineA}/shares`, b)).status, 404, 'only your own seat');
    const made = await call('POST', `/api/prime/bookings/${mineA}/shares`, a);
    assert.equal(made.status, 201);
    const { token, id: shareId } = made.body.share;
    let seen = (await pub(token)).body.trip;
    assert.deepEqual([seen.kind, seen.status, seen.eta.target], ['prime', 'accepted', 'pickup']);
    assert.equal(seen.driver.first_name, 'Ravi');
    assert.ok(seen.driver.location, 'live car position while heading to the hub');
    assert.match(seen.pickup.address, /Koramangala/);
    assert.equal(seen.destination.address, ITPL.address);
    const text = JSON.stringify(seen);
    assert.ok(!/@|\+91|phone/.test(text), 'no emails or phone numbers');
    assert.ok(!text.includes(b.name), 'no co-rider names');

    const act = (body) => call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, body);
    await act({ action: 'arrive' });
    assert.ok((await pub(token)).body.trip.arrived_at, 'car at the hub');
    for (const u of [a, b]) {
      const r = (await call('GET', '/api/prime/ride', u)).body;
      await act({ action: 'board', booking_id: r.booking.id, pin: r.booking.board_pin });
    }
    await act({ action: 'start' });
    seen = (await pub(token)).body.trip;
    assert.deepEqual([seen.status, seen.eta.target, seen.stops_before], ['in_progress', 'destination', 1], 'the nearer drop-off comes first');
    const [first, second] = (await call('GET', '/api/prime/driver/trip', pro)).body.trip.stops;
    await act({ action: 'drop', booking_id: first.booking_id });
    assert.equal((await pub(token)).body.trip.stops_before, 0);
    await act({ action: 'drop', booking_id: second.booking_id });
    seen = (await pub(token)).body.trip;
    assert.equal(seen.status, 'completed');
    assert.equal(seen.driver.location, null, 'no live position after the rider is dropped');

    assert.equal((await call('DELETE', `/api/shares/${shareId}`, a)).status, 200);
    assert.equal((await pub(token)).status, 404, 'turned-off links show nothing');
  });

  test('boarding PINs: a wrong PIN is refused; a rider who never boards is a no-show (20% fee)', async () => {
    const a = await member();
    const b = await member();
    const tripId = (await book(a, ITPL, 8)).body.trip.id;
    await book(b, ITPL_GATE, 8, tripId);
    const pro = await createUser(db, { role: 'driver', vehicle: 'Lexus ES' });
    await db.query(`update public.drivers set tier='premium' where id=$1`, [pro.driverId]);
    await placeDriver(db, pro.driverId, { lat: 12.935, lng: 77.63 });
    await prime.tick();
    const act = (body) => call('POST', `/api/prime/driver/trips/${tripId}/action`, pro, body);
    await act({ action: 'arrive' });
    const mine = (await call('GET', '/api/prime/ride', a)).body;
    const wrong = mine.booking.board_pin === '0000' ? '1111' : '0000';
    const bad = await act({ action: 'board', booking_id: mine.booking.id, pin: wrong });
    assert.deepEqual([bad.status, bad.body.error.code], [422, 'RIDE_PIN_INCORRECT']);
    assert.equal((await act({ action: 'start' })).body.error.code, 'PRIME_NO_RIDER_BOARDED', 'cannot leave with nobody checked in');

    assert.equal((await act({ action: 'board', booking_id: mine.booking.id, pin: mine.booking.board_pin })).status, 200);
    assert.equal((await act({ action: 'start' })).status, 200, 'leaves with the riders who checked in');
    const { rows } = await db.query('select user_id, status, cancellation_fee from public.prime_bookings where trip_id=$1', [tripId]);
    const absent = rows.find((r) => r.user_id === b.id);
    assert.deepEqual([absent.status, Number(absent.cancellation_fee)], ['cancelled', 42], 'no-show pays 20% of the ₹211 seat');
    assert.equal(rows.find((r) => r.user_id === a.id).status, 'onboard');
  });

  test('cancelling: allowed before the car arrives; the last cancellation cancels the empty trip', async () => {
    const a = await member();
    const r = await book(a, ITPL, 60);
    const del = await call('DELETE', `/api/prime/bookings/${r.body.booking.id}`, a);
    assert.equal(del.status, 200);
    const { rows: [t] } = await db.query('select status from public.prime_trips where id=$1', [r.body.trip.id]);
    assert.equal(t.status, 'cancelled');
    assert.equal((await call('GET', '/api/prime/ride', a)).body.trip, null);
  });

  test('cancellation fee: free until the chauffeur has driven 1.5 km towards the hub, then 20% of the seat', async () => {
    const a = await member();
    const b = await member();
    const tripId = (await book(a, ITPL, 8)).body.trip.id;
    await book(b, ITPL_GATE, 8, tripId);
    const pro = await createUser(db, { role: 'driver', vehicle: 'BMW 5 Series' });
    await db.query(`update public.drivers set tier='premium' where id=$1`, [pro.driverId]);
    await placeDriver(db, pro.driverId, { lat: 12.95, lng: 77.63 });
    await prime.tick();
    const mine = (await call('GET', '/api/prime/ride', a)).body;
    assert.equal(mine.trip.status, 'confirmed');
    const quote = async () => (await call('GET', `/api/prime/bookings/${mine.booking.id}/cancellation`, a)).body.cancellation;

    await placeDriver(db, pro.driverId, { lat: 12.95 - 0.009, lng: 77.63 }); // ~1 km driven
    assert.equal((await quote()).fee, 0, 'free under 1.5 km');
    await placeDriver(db, pro.driverId, { lat: 12.95 - 0.018, lng: 77.63 }); // ~2 km driven
    assert.deepEqual([(await quote()).fee, (await quote()).reason], [42, 'driven']);

    const del = await call('DELETE', `/api/prime/bookings/${mine.booking.id}`, a);
    assert.equal(del.status, 200);
    assert.equal(del.body.cancellation_fee, 42);
    const { rows: [row] } = await db.query('select status, cancellation_fee from public.prime_bookings where id=$1', [mine.booking.id]);
    assert.deepEqual([row.status, Number(row.cancellation_fee)], ['cancelled', 42]);
    const { rows: [trip] } = await db.query('select status from public.prime_trips where id=$1', [tripId]);
    assert.equal(trip.status, 'confirmed', 'the other rider still has the car');
  });

  test('demo: searches get sample co-riders; an autopilot premium car runs a joined trip end to end', async () => {
    const auto = await createUser(db, { role: 'driver', email: 'driver4@demo.ridehail.test', vehicle: 'BMW 5 Series (demo)' });
    await db.query(`update public.drivers set tier='premium' where id=$1`, [auto.driverId]);
    for (let i = 0; i < 3; i += 1) {
      const d = await createUser(db, { email: `exec${i + 1}@demo.ridehail.test`, name: `Demo Exec${i}` });
      await call('POST', '/api/prime/membership', d, application({ designation: `Demo Director ${i}`, seniority: 'director' }));
    }
    const me = await member();
    const found = (await search(me, ITPL, 5)).body.matches;
    assert.ok(found.length >= 1, 'sample co-riders appear');
    assert.ok(found[0].co_riders.length >= 1);
    // Sample rides with only demo riders never take the car.
    await prime.tick();
    assert.equal((await db.query(`select count(*)::int n from public.prime_trips where status='confirmed'`)).rows[0].n, 0);

    const pick = [...found].filter((x) => x.seats_left > 0).sort((x, y) => new Date(x.departure_at) - new Date(y.departure_at))[0];
    const joined = await book(me, ITPL, 5, pick.trip_id);
    assert.equal(joined.status, 201);
    await prime.tick();
    let ride = (await call('GET', '/api/prime/ride', me)).body;
    assert.equal(ride.trip.status, 'confirmed');
    assert.equal(ride.trip.driver.vehicle_model, 'BMW 5 Series (demo)');
    for (const step of [45_000, 16_000, 130_000]) { clock += step; await prime.tick(); }
    ride = (await call('GET', '/api/prime/ride', me)).body;
    assert.equal(ride.trip.status, 'completed');
    assert.ok(ride.trip.stops.every((s) => s.status === 'dropped'));
    assert.equal((await db.query('select is_online from public.drivers where id=$1', [auto.driverId])).rows[0].is_online, false, 'autopilot car goes off duty');
  });

  test('demo: a ride booked for later gets a demo car at once and runs in about a minute; real chauffeurs keep the schedule', async () => {
    const auto = await createUser(db, { role: 'driver', email: 'driver5@demo.ridehail.test', vehicle: 'Mercedes-Benz E-Class (demo)' });
    await db.query(`update public.drivers set tier='premium' where id=$1`, [auto.driverId]);
    const real = await createUser(db, { role: 'driver', vehicle: 'Audi A6' }); // a real premium chauffeur, online
    await db.query(`update public.drivers set tier='premium' where id=$1`, [real.driverId]);
    await placeDriver(db, real.driverId, { lat: 12.93, lng: 77.628 });

    const me = await member();
    const booked = await book(me, ITPL, 120); // two hours ahead
    assert.equal(booked.status, 201);
    await prime.tick();
    let ride = (await call('GET', '/api/prime/ride', me)).body;
    assert.equal(ride.trip.status, 'confirmed', 'assigned now, not 10 minutes before departure');
    assert.match(ride.trip.driver.vehicle_model, /\(demo\)$/, 'the early car is a demo car, never the real chauffeur');
    assert.notEqual(ride.trip.driver.vehicle_model, 'Audi A6');
    assert.ok(Math.abs(new Date(ride.trip.departure_at) - clock) < 5_000, 'departure moves to now');

    for (const step of [13_000, 7_000, 36_000]) { clock += step; await prime.tick(); }
    ride = (await call('GET', '/api/prime/ride', me)).body;
    assert.equal(ride.trip.status, 'completed', 'the whole demo trip takes under a minute');
  });
});
