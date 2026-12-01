import { mobileDigits } from '../lib/phone.js';

/** 10-digit Indian mobile with a fixed +91. `value` and `onChange` work with the 10 digits only. */
export default function PhoneInput({ id, value, onChange, className = '', ...rest }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center font-medium text-muted" aria-hidden>+91</span>
      <input id={id} type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={16} pattern="[6-9][0-9]{9}"
        placeholder="98450 12345" className={`input !pl-14 ${className}`} value={value}
        onChange={(e) => onChange(mobileDigits(e.target.value))} title="10-digit mobile number" {...rest} />
    </div>
  );
}
