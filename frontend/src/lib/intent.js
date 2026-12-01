/**
 * Where the customer was trying to go before they had to sign up or log in ("intent").
 * Kept in sessionStorage so it survives the Google sign-in redirect and an email-confirmation round trip
 * in the same tab. Only internal app paths are accepted, so a link can never send someone off-site.
 */
const KEY = 'delta.next';
const SAFE = /^\/(passenger|driver)\/[A-Za-z0-9/_-]*$/;

export const isSafeNext = (path) => typeof path === 'string' && SAFE.test(path);

export function rememberNext(path) {
  if (!isSafeNext(path)) return;
  try { sessionStorage.setItem(KEY, path); } catch { /* storage unavailable */ }
}

export function peekNext() {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

/** Forget the remembered destination (called once the signed-in customer has arrived inside the app). */
export function clearNext() {
  try { sessionStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

/**
 * Where to send a signed-in account: its remembered destination if it belongs to its role, else its home.
 * Pure (reads only): render functions may run twice, so clearing happens later, in clearNext().
 */
export function homeFor(me) {
  if (me.profile.needs_onboarding) return '/onboarding';
  const role = me.user.role;
  const next = peekNext();
  return next && next.startsWith(`/${role}/`) ? next : `/${role}/dashboard`;
}

/** Words for "continue to …" on the sign-up and log-in pages. */
export const continueLabel = (next) => (next?.startsWith('/passenger/prime') ? 'Delta Prime'
  : next?.startsWith('/passenger/ride') ? 'your ride' : null);

/** Sign-up / log-in links that carry the destination along (e.g. "Apply for Delta Prime" → sign up → Prime). */
export const signupTo = (next, role = 'passenger') => `/signup?role=${role}${isSafeNext(next) ? `&next=${encodeURIComponent(next)}` : ''}`;
export const loginTo = (next) => `/login${isSafeNext(next) ? `?next=${encodeURIComponent(next)}` : ''}`;
