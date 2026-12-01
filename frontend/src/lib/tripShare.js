import { api } from '../services/api.js';

/**
 * The live trip link for a ride, created once and reused (the server stores only a hash of the token, so the link
 * can't be fetched again later; this device remembers it until it expires).
 */
const key = (rideId) => `delta.share.${rideId}`;

export const shareUrl = (token) => `${window.location.origin}/share/${token}`;

export function rememberedLink(rideId) {
  try {
    const v = JSON.parse(sessionStorage.getItem(key(rideId)) ?? 'null');
    return v && new Date(v.expires_at) > new Date() ? v : null;
  } catch { return null; }
}

/** `create` makes the link on the server: a regular ride by default, or a Prime seat (api.prime.share). */
export async function getTripLink(rideId, create = api.createShare) {
  const known = rememberedLink(rideId);
  if (known) return known;
  const { share } = await create(rideId);
  const link = { id: share.id, url: shareUrl(share.token), expires_at: share.expires_at };
  try { sessionStorage.setItem(key(rideId), JSON.stringify(link)); } catch { /* storage unavailable */ }
  return link;
}

export function forgetLink(rideId) {
  try { sessionStorage.removeItem(key(rideId)); sessionStorage.removeItem(`${key(rideId)}.sent`); } catch { /* ignore */ }
}

/** "Shared with contacts" marker for a ride, so the prompt on the ride screen folds away once sent. */
export const markShared = (rideId) => { try { sessionStorage.setItem(`${key(rideId)}.sent`, '1'); } catch { /* ignore */ } };
export const wasShared = (rideId) => { try { return sessionStorage.getItem(`${key(rideId)}.sent`) === '1'; } catch { return false; } };

/** Phone formats: tel/SMS keep "+"; WhatsApp wants digits with the country code (Indian 10-digit numbers get 91). */
export const telOf = (p = '') => p.replace(/[^\d+]/g, '');
export const whatsappOf = (p = '') => {
  const d = p.replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d.replace(/^0+/, '');
};

/** The message contacts receive: who's driving, which car, and the live link. */
export function tripMessage(ride, url, label = 'a Delta ride') {
  const car = ride.driver ? ` with ${ride.driver.name?.split(' ')[0] ?? 'my driver'} (${[ride.driver.vehicle_model, ride.driver.vehicle_registration].filter(Boolean).join(', ')})` : '';
  return `I'm on ${label}${car}. Follow my trip live: ${url}`;
}
