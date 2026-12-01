/** Indian mobile numbers: the rider types 10 digits after a fixed +91; we store "+91 98450 12345". */
export const mobileDigits = (raw = '') => {
  let d = String(raw).replace(/\D/g, '');
  // A typed or pasted country code / trunk zero in front ("+91 98450 12345", "098450 12345") is not part of the number.
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  else if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
};
export const isMobile = (digits) => /^[6-9]\d{9}$/.test(digits);
export const formatMobile = (digits) => `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
export const MOBILE_ERROR = 'Enter your 10-digit mobile number (starts with 6, 7, 8 or 9).';
