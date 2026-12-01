// Ride PINs: the rider's 4-digit PIN starts a regular ride; each Prime rider boards with their own PIN.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, createUser, placeDriver, resetState, PICKUP, DESTINATION, northKm } from './helpers/db.js';
import { createPgStore } from './helpers/pgStore.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/index.js';

const quiet = { error() {}, warn() {}, log() {} };
const routeService = { async getRoute() { return { distanceKm: 8, durationMinutes: 20, source: 'test' }; } };

async function server(config) {
  const db = await createTestDb();
  const built = createApp({ config, store: createPgStore(db), routeService, verifyToken: async (t) => ({ id: t }), logger: quiet });
  const srv = built.app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, user, body) => {
    const res = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.id}` }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  return { db, srv, call, built };
}

describe('Ride PIN (regular rides)', () => {
  let db, srv, call, p1, d1;
  before(async () => {
    ({ db, srv, call } = await server(loadConfig({})));
    p1 = await createUser(db);
    d1 = await createUser(db, { role: 'driver', vehicle: 'Swift' });
  });
  after(() => srv.close());
  beforeEach(() => resetState(db));

  async function acceptedRide() {
    await placeDriver(db, d1.driverId, { lat: northKm(1), lng: PICKUP.longitude });
    const booked = await call('POST', '/api/rides', p1, { pickup: PICKUP, destination: DESTINATION, idempotencyKey: `k-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
    const offers = await call('GET', '/api/drivers/offers', d1);
    await call('POST', `/api/offers/${offers.body.offers[0].id}/accept`, d1);
    return booked.body.ride.id;
  }

  test('the rider sees a 4-digit PIN; the driver only learns that one is needed', async () => {
    const id = await acceptedRide();
    const rider = (await call('GET', `/api/rides/${id}`, p1)).body.ride;
    assert.match(rider.start_pin, /^\d{4}$/);
    const driver = (await call('GET', `/api/rides/${id}`, d1)).body.ride;
    assert.equal(driver.start_pin_required, true);
    assert.equal(driver.start_pin, undefined);
    assert.ok(!JSON.stringify(driver).includes(rider.start_pin) || rider.start_pin === '0000', 'the PIN is not in the driver view');
  });

  test('starting needs the right PIN; wrong PINs are refused; the right one starts the trip', async () => {
    const id = await acceptedRide();
    const pin = (await call('GET', `/api/rides/${id}`, p1)).body.ride.start_pin;
    const wrong = pin === '0000' ? '1111' : '0000';
    assert.equal((await call('POST', `/api/rides/${id}/start`, d1)).body.error.code, 'RIDE_PIN_REQUIRED');
    const bad = await call('POST', `/api/rides/${id}/start`, d1, { pin: wrong });
    assert.deepEqual([bad.status, bad.body.error.code], [422, 'RIDE_PIN_INCORRECT']);
    assert.equal((await call('POST', `/api/rides/${id}/start`, d1, { pin: '12' })).status, 400, 'PINs are 4 digits');
    const ok = await call('POST', `/api/rides/${id}/start`, d1, { pin });
    assert.equal(ok.body.ride.status, 'in_progress');
    assert.equal((await call('GET', `/api/rides/${id}`, p1)).body.ride.start_pin, null, 'no PIN once the trip is under way');
  });

  test('after 10 wrong PINs the ride is locked', async () => {
    const id = await acceptedRide();
    const pin = (await call('GET', `/api/rides/${id}`, p1)).body.ride.start_pin;
    const wrong = pin === '0000' ? '1111' : '0000';
    for (let i = 0; i < 10; i += 1) await call('POST', `/api/rides/${id}/start`, d1, { pin: wrong });
    const locked = await call('POST', `/api/rides/${id}/start`, d1, { pin });
    assert.deepEqual([locked.status, locked.body.error.code], [429, 'RIDE_PIN_LOCKED']);
  });
});
