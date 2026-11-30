import { haversineKm } from '../matching/geo.js';

/**
 * Cancellation fee rule (regular rides and Delta Prime seats):
 * a rider who cancels after the driver has ARRIVED, or has already driven at least `freeKm` towards them,
 * pays `percent`% of the price. Before that, cancelling is free. The chauffeur keeps the fee.
 */
export const DEFAULT_CANCELLATION = { percent: 20, freeKm: 1.5 };

/** Length of a driven path, in km (consecutive points, straight segments). */
export function pathKm(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]; const b = points[i];
    total += haversineKm(a.latitude, a.longitude, b.latitude, b.longitude);
  }
  return total;
}

/**
 * @returns {{ fee: number, percent: number, reason: 'arrived'|'driven'|null, driven_km: number, free_km: number }}
 */
export function cancellationQuote({ price, arrived, drivenKm }, cfg = DEFAULT_CANCELLATION) {
  const driven = Math.round((drivenKm || 0) * 10) / 10;
  const reason = arrived ? 'arrived' : (drivenKm || 0) >= cfg.freeKm ? 'driven' : null;
  const fee = reason ? Math.round((Number(price) * cfg.percent) / 100) : 0;
  return { fee, percent: cfg.percent, reason, driven_km: driven, free_km: cfg.freeKm };
}
