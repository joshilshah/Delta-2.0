import { inr } from './format.js';

/**
 * Ask the rider to confirm a cancellation, telling them up front whether a fee applies.
 * `getQuote` resolves to { cancellation: { fee, percent, reason, driven_km, free_km, price } }.
 * Returns true to go ahead. If the quote can't be loaded, falls back to a plain confirmation.
 */
export async function confirmCancellation(getQuote, { what = 'ride', who = 'driver', priceLabel = 'fare' } = {}) {
  let q;
  try { q = (await getQuote())?.cancellation ?? null; } catch { q = null; }
  if (!q) return window.confirm(`Cancel this ${what}?`);
  if (!q.fee) {
    return window.confirm(`Cancel this ${what}?\n\nIt’s free right now. A ${q.percent}% fee applies once your ${who} has driven ${q.free_km} km to you or has arrived.`);
  }
  const why = q.reason === 'arrived' ? `Your ${who} has already arrived` : `Your ${who} has already driven ${q.driven_km} km to you`;
  return window.confirm(`Cancel this ${what}?\n\n${why}, so a cancellation fee of ${inr(q.fee)} (${q.percent}% of the ${inr(q.price)} ${priceLabel}) applies. It goes to your ${who}.`);
}

/** One line for a cancelled ride, from the rider's or the driver's side. */
export function cancelledLine(ride, viewer) {
  const fee = Number(ride.cancellation_fee || 0);
  if (viewer === 'driver') {
    if (ride.cancelled_by === 'driver') return 'Cancelled by you. You’re available again.';
    return fee ? `Cancelled by the passenger. You earn the ${inr(fee)} cancellation fee.` : 'Cancelled by the passenger. You’re available again.';
  }
  if (ride.cancelled_by === 'driver') return 'Cancelled by the driver. Nothing was charged.';
  return fee ? `Cancelled by you. A ${inr(fee)} cancellation fee applies, as your driver was already on the way.` : 'Cancelled by you. Nothing was charged.';
}
