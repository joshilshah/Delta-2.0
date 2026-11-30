// Cancellation fee on regular rides: free until the driver has arrived or driven 1.5 km towards the rider,
// then 20% of the fare, kept by the driver.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, createUser, placeDriver, resetState, PICKUP, DESTINATION, northKm } from './helpers/db.js';
import { createPgStore } from './helpers/pgStore.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';
import { cancellationQuote, pathKm } from '../src/services/cancellationPolicy.js';

const config = loadConfig({});
const quiet = { error() {}, warn() {}, log() {} };
const routeService = { async getRoute() { return { distanceKm: 8, durationMinutes: 20, source: 'test' }; } }; // fare ₹176
let db, server, base, p1, d1;

async function call(method, path, user, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.id}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

async function matchedRide() {
  await placeDriver(db, d1.driverId, { lat: northKm(1), lng: PICKUP.longitude });
  const booked = await call('POST', '/api/rides', p1, { pickup: PICKUP, destination: DESTINATION, idempotencyKey: `k-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
  assert.equal(booked.status, 201);
  const offers = await call('GET', '/api/drivers/offers', d1);
  assert.equal((await call('POST', `/api/offers/${offers.body.offers[0].id}/accept`, d1)).status, 200);
  return booked.body.ride.id;
}
const drive = async (...kms) => { for (const k of kms) await call('POST', '/api/drivers/location', d1, { latitude: northKm(k), longitude: PICKUP.longitude }); };
const quote = async (id) => (await call('GET', `/api/rides/${id}/cancellation`, p1)).body.cancellation;

describe('Cancellation fee', () => {
  before(async () => {
    db = await createTestDb();
    const built = createApp({ config, store: createPgStore(db), routeService, verifyToken: async (t) => ({ id: t }), logger: quiet });
    server = built.app.listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
    p1 = await createUser(db);
    d1 = await createUser(db, { role: 'driver', vehicle: 'Swift' });
  });
  after(() => server.close());
  beforeEach(() => resetState(db));

  test('rule: 20% once arrived or after 1.5 km driven, otherwise free', () => {
    assert.equal(cancellationQuote({ price: 176, arrived: false, drivenKm: 1.4 }).fee, 0);
    assert.deepEqual(cancellationQuote({ price: 176, arrived: false, drivenKm: 1.5 }), { fee: 35, percent: 20, reason: 'driven', driven_km: 1.5, free_km: 1.5 });
    assert.equal(cancellationQuote({ price: 176, arrived: true, drivenKm: 0 }).reason, 'arrived');
    assert.ok(Math.abs(pathKm([{ latitude: northKm(0), longitude: 0 }, { latitude: northKm(1), longitude: 0 }, { latitude: northKm(0), longitude: 0 }]) - 2) < 0.01);
  });

  test('free while the driver has driven under 1.5 km', async () => {
    const id = await matchedRide();
    await drive(1, 0.6);
    const q = await quote(id);
    assert.deepEqual([q.fee, q.reason, q.price], [0, null, 176]);
    const res = await call('POST', `/api/rides/${id}/cancel`, p1);
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.ride.status, res.body.ride.cancellation_fee], ['cancelled', 0]);
  });

  test('20% of the fare once the driver has driven 1.5 km towards the rider; the driver earns it', async () => {
    const id = await matchedRide();
    await drive(1, 0.5, 0, -0.6); // 1.6 km of driving
    const q = await quote(id);
    assert.deepEqual([q.fee, q.reason], [35, 'driven']);
    const res = await call('POST', `/api/rides/${id}/cancel`, p1);
    assert.equal(res.body.ride.cancellation_fee, 35);

    const earnings = (await call('GET', '/api/drivers/earnings', d1)).body;
    const item = earnings.trips.find((t) => t.id === id);
    assert.deepEqual([item.kind, item.fare], ['cancellation_fee', 35]);
    assert.equal((await call('GET', `/api/rides/${id}`, d1)).body.ride.cancellation_fee, 35, 'the driver sees the fee too');
  });

  test('20% once the driver has arrived, even without driving far', async () => {
    const id = await matchedRide();
    assert.equal((await call('POST', `/api/rides/${id}/arrived`, d1)).status, 200);
    const q = await quote(id);
    assert.deepEqual([q.fee, q.reason], [35, 'arrived']);
    assert.equal((await call('POST', `/api/rides/${id}/cancel`, p1)).body.ride.cancellation_fee, 35);
  });

  test('no fee when the driver cancels, and only the rider can ask for a quote', async () => {
    const id = await matchedRide();
    await drive(1, 0.5, 0, -0.6);
    assert.equal((await call('GET', `/api/rides/${id}/cancellation`, d1)).status, 403);
    const res = await call('POST', `/api/rides/${id}/cancel`, d1);
    assert.deepEqual([res.body.ride.status, res.body.ride.cancellation_fee], ['cancelled', 0]);
  });
});
