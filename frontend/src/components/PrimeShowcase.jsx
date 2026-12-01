import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Car, Check, Clock3, Crown, Leaf, MapPin, Sparkles, Users } from 'lucide-react';

// Example route for the price comparison: Raheja Residency (Koramangala) -> Embassy Golf Links (~3.8 km straight line).
const EXAMPLE = { km: 3.8 * 1.3, min: Math.ceil(((3.8 * 1.3) / 25) * 60) };
const SEAT = 1.2; // multipliers match the Prime defaults on the server
const PRIVATE = 2.5;
const HUBS = ['Prestige Shantiniketan · Whitefield', 'Embassy Lake Terraces · Hebbal', 'Adarsh Palm Retreat · Bellandur', 'Raheja Residency · Koramangala', 'Brigade Gateway · Malleshwaram', 'Kingfisher Towers · UB City'];
// Fictional people, for illustration only.
const CO_RIDERS = [
  { name: 'Ananya R.', title: 'CTO · Finstack', why: 'Fintech · AI', drop: 'Embassy Golf Links' },
  { name: 'Rohan K.', title: 'Director of Product · Kartwise', why: 'Shared interest: Cricket', drop: 'Domlur' },
];

const initials = (n) => n.split(/\s+/).map((p) => p[0]).join('').slice(0, 2);

/** A live-feeling preview of a Prime match: seats fill one by one, then the car is assigned. */
function MatchPreview() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setInterval(() => setStep((s) => (s + 1) % 5), 1800);
    return () => clearInterval(t);
  }, []);
  const seats = Math.min(3, 1 + step);
  return (
    <div className="rounded-[28px] bg-[#0f1219] p-5 text-white shadow-2xl ring-1 ring-[#f2d58a]/25 sm:p-6">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-widest text-[#f2d58a]"><Crown className="h-4 w-4" aria-hidden />PRIME RIDE · 8:45 AM</span>
        <span className="text-xs text-white/60">Raheja Residency</span>
      </div>
      <div className="mt-4 flex items-center gap-2" aria-label={`${seats} of 3 seats taken`}>
        {[0, 1, 2].map((i) => (
          <span key={i} className={`h-2 flex-1 rounded-full transition-colors duration-500 ${i < seats ? 'bg-[#f2d58a]' : 'bg-white/15'}`} />
        ))}
      </div>
      <ul className="mt-4 space-y-2.5">
        <li className="flex items-center gap-3 rounded-2xl bg-white/5 p-3 ring-1 ring-white/10">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-[#2F5BFF] text-xs font-bold">You</span>
          <span className="text-sm"><span className="font-semibold">You</span><span className="block text-xs text-white/60">CEO · drop at Embassy Golf Links</span></span>
        </li>
        {CO_RIDERS.map((r, i) => (
          <li key={r.name} className={`flex items-center gap-3 rounded-2xl bg-white/5 p-3 ring-1 ring-white/10 transition-all duration-500 ${seats > i + 1 ? 'opacity-100' : 'translate-y-1 opacity-0'}`}>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-white/15 text-xs font-bold">{initials(r.name)}</span>
            <span className="min-w-0 flex-1 text-sm"><span className="font-semibold">{r.name}</span> · {r.title}<span className="block truncate text-xs text-white/60">drops at {r.drop}</span></span>
            <span className="hidden shrink-0 items-center gap-1 rounded-full bg-[#f2d58a]/15 px-2 py-1 text-[11px] font-semibold text-[#f2d58a] sm:inline-flex"><Sparkles className="h-3 w-3" aria-hidden />{r.why}</span>
          </li>
        ))}
      </ul>
      <div className={`mt-4 flex items-center gap-3 rounded-2xl p-3 text-sm transition-colors duration-500 ${step >= 3 ? 'bg-[#f2d58a] text-ink' : 'bg-white/5 text-white/60 ring-1 ring-white/10'}`}>
        <Car className="h-5 w-5 shrink-0" aria-hidden />
        {step >= 3 ? <span><b>Mercedes-Benz E-Class</b> assigned · Karan arrives 8:42</span> : <span>Matching leaders heading your way…</span>}
      </div>
    </div>
  );
}

function PriceCompare({ pricing }) {
  const base = pricing ?? { base_fare: 40, per_km_rate: 12, per_minute_rate: 2 };
  const minimum = Number(base.minimum_fare ?? 100); // no ride costs less than the minimum fare
  const regular = Math.max(minimum, Math.round(base.base_fare + EXAMPLE.km * base.per_km_rate + EXAMPLE.min * base.per_minute_rate));
  const rows = [
    ['Regular solo cab', regular, 'bg-white/30'],
    ['Delta Prime seat', Math.round(regular * SEAT), 'bg-[#f2d58a]'],
    ['Private premium car', Math.round(regular * PRIVATE), 'bg-white/15'],
  ];
  const max = Math.round(regular * PRIVATE);
  return (
    <div className="space-y-4">
      {rows.map(([label, value, color]) => (
        <div key={label}>
          <div className="mb-1.5 flex items-baseline justify-between text-sm"><span className={label.startsWith('Delta') ? 'font-semibold text-[#f2d58a]' : 'text-white/75'}>{label}</span><span className="num font-semibold">₹{value}</span></div>
          <div className="h-2.5 rounded-full bg-white/10"><div className={`h-full origin-left animate-[growx_1s_ease-out_both] rounded-full ${color}`} style={{ width: `${(value / max) * 100}%` }} /></div>
        </div>
      ))}
      <p className="text-xs text-white/55">Example: Koramangala → Embassy Golf Links. A full Prime car pays its chauffeur ₹{Math.round(regular * SEAT) * 3}, about {((SEAT * 3)).toFixed(1)}× a regular trip.</p>
    </div>
  );
}

/** Landing-page section for Delta Prime: premium shared commutes for leaders. */
export default function PrimeShowcase({ pricing, ctaTo, ctaLabel = 'Apply for Delta Prime' }) {
  const values = [
    [Clock3, 'Time back', 'No driving, no parking, no surprises. Your usual departure, planned the night before or ten minutes out.'],
    [Users, 'Like-minded co-riders', 'At most two other verified leaders, matched by route, time, industry and interests.'],
    [Car, 'Premium fleet only', 'Executive sedans and professional chauffeurs. Every car, every time.'],
    [Leaf, 'One car, not three', 'Fewer cars on Bengaluru’s busiest roads, for about the price of riding alone.'],
  ];
  const steps = [
    ['Apply & get verified', 'Title, company and seniority. Leaders are approved in minutes.'],
    ['Pick your hub & time', 'Your residence is the pickup hub. Choose your office and departure.'],
    ['Get matched', 'See who you’d ride with and why, then join a ride or start your own.'],
    ['Ride premium', 'Car assigned 10 minutes before. Track it live, drop-offs in route order.'],
  ];
  return (
    <section id="prime" className="theme-night scroll-mt-6 bg-[#07090d] text-fg">
      <div className="wrap py-20 sm:py-28">
        <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f2d58a]/10 px-3 py-1 text-xs font-semibold tracking-widest text-[#f2d58a] ring-1 ring-[#f2d58a]/30"><Crown className="h-3.5 w-3.5" aria-hidden />DELTA PRIME</span>
            <h2 className="mt-5 text-4xl font-semibold leading-[1.05] sm:text-6xl">Your commute, shared with <span className="serif text-[#f2d58a]">people like you.</span></h2>
            <p className="mt-5 max-w-xl text-lg text-white/70">A premium car from your residence to the office, shared with at most two verified leaders going your way. You get the time and the company; the city gets fewer cars.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={ctaTo} className="btn-volt btn-lg">{ctaLabel} <ArrowRight className="h-4 w-4" aria-hidden /></Link>
              <a href="#prime-how" className="btn-lg inline-flex items-center rounded-full px-6 font-semibold text-white/80 ring-1 ring-white/20 hover:bg-white/10">How it works</a>
            </div>
          </div>
          <MatchPreview />
        </div>

        <div className="mt-16 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {values.map(([Icon, title, body]) => (
            <div key={title} className="rounded-3xl bg-white/[0.04] p-5 ring-1 ring-white/10">
              <Icon className="h-6 w-6 text-[#f2d58a]" aria-hidden />
              <h3 className="mt-3 text-lg font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-white/65">{body}</p>
            </div>
          ))}
        </div>

        <div id="prime-how" className="mt-16 grid scroll-mt-6 gap-10 lg:grid-cols-2">
          <div>
            <h3 className="text-2xl font-semibold">How Prime works</h3>
            <ol className="mt-6 space-y-5">
              {steps.map(([title, body], i) => (
                <li key={title} className="flex gap-4">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#f2d58a]/15 font-semibold text-[#f2d58a]">{i + 1}</span>
                  <span><span className="block font-semibold">{title}</span><span className="text-sm text-white/65">{body}</span></span>
                </li>
              ))}
            </ol>
          </div>
          <div className="rounded-3xl bg-white/[0.04] p-6 ring-1 ring-white/10">
            <h3 className="text-2xl font-semibold">Premium, at about a regular fare</h3>
            <p className="mt-1 mb-6 text-sm text-white/65">You pay for one seat in a premium car. The chauffeur earns every seat.</p>
            <PriceCompare pricing={pricing} />
          </div>
        </div>

        <div className="mt-16 rounded-3xl bg-white/[0.04] p-6 ring-1 ring-white/10">
          <p className="flex items-center gap-2 font-semibold"><MapPin className="h-5 w-5 text-[#f2d58a]" aria-hidden />Launching at Bengaluru’s premium residences</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {HUBS.map((h) => <span key={h} className="rounded-full bg-white/5 px-3.5 py-1.5 text-sm text-white/80 ring-1 ring-white/10">{h}</span>)}
          </div>
          <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-white/55">
            <span className="inline-flex items-center gap-1.5"><BadgeCheck className="h-4 w-4" aria-hidden />Every member verified</span>
            <span className="inline-flex items-center gap-1.5"><Check className="h-4 w-4" aria-hidden />Phone numbers never shared with co-riders</span>
            <span className="inline-flex items-center gap-1.5"><Check className="h-4 w-4" aria-hidden />Max 3 riders per car</span>
          </p>
        </div>
      </div>
    </section>
  );
}
