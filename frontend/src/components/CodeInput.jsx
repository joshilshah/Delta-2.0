/**
 * One-time-code entry: a single numeric field (so paste and phone autofill work) styled as a row of digits.
 * Used for the 6-digit sign-up email code and the 4-digit ride PIN.
 */
export default function CodeInput({ id, length = 6, value, onChange, label, autoFocus = false, disabled = false }) {
  return (
    <div>
      {label && <label className="label" htmlFor={id}>{label}</label>}
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, length))}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern={`\\d{${length}}`}
        maxLength={length}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={'•'.repeat(length)}
        aria-label={label ? undefined : `${length}-digit code`}
        className="input mono text-center !text-3xl font-semibold tracking-[0.5em] placeholder:tracking-[0.5em]"
      />
    </div>
  );
}
