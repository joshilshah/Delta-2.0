import { useEffect, useState } from 'react';
import { MailCheck } from 'lucide-react';
import CodeInput from './CodeInput.jsx';
import { Alert, Spinner } from './ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const COOLDOWN_S = 60;

/**
 * Second step of sign-up: enter the 6-digit code emailed to the new address. A correct code confirms the email and
 * signs the person in (the sign-up page then forwards them to where they were heading).
 */
export default function EmailCodeStep({ email, onBack }) {
  const { verifySignupCode, resendSignupCode } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [wait, setWait] = useState(COOLDOWN_S);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function verify(e) {
    e?.preventDefault();
    if (code.length !== 6) return setError('Enter the 6-digit code from the email.');
    setBusy(true); setError(null); setNotice(null);
    const { error: err } = await verifySignupCode(email, code);
    if (err) { setBusy(false); setError(/expired|invalid/i.test(err.message) ? 'That code is wrong or has expired. Check the latest email, or send a new code.' : err.message); }
    // Success: the auth listener signs them in and the page redirects; keep the spinner until then.
  }

  async function resend() {
    setError(null); setNotice(null);
    const { error: err } = await resendSignupCode(email);
    if (err) return setError(/rate|seconds|limit/i.test(err.message) ? 'Too many emails just now. Wait a minute, then try again.' : err.message);
    setNotice('A new code is on its way.');
    setWait(COOLDOWN_S);
  }

  return (
    <form onSubmit={verify} className="space-y-5">
      <div>
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-accent/10 text-accent"><MailCheck className="h-6 w-6" aria-hidden /></span>
        <h1 className="mt-4 text-[34px] font-semibold leading-tight">Check your <span className="serif text-accent">email</span></h1>
        <p className="mt-2 text-sm text-muted">We sent a 6-digit code to <strong className="text-fg">{email}</strong>. Enter it to verify it’s you.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      <CodeInput id="email-code" length={6} value={code} onChange={setCode} label="Verification code" autoFocus />
      <button className="btn-primary btn-lg w-full" disabled={busy || code.length !== 6}>{busy && <Spinner />} Verify and continue</button>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <button type="button" className="font-semibold text-fg underline underline-offset-4 disabled:text-muted disabled:no-underline" disabled={wait > 0} onClick={resend}>
          {wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
        </button>
        {onBack && <button type="button" className="text-muted underline underline-offset-4 hover:text-fg" onClick={onBack}>Use a different email</button>}
      </div>
    </form>
  );
}
