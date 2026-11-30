# Features and screens

## Public pages

| Page | Path | What's there |
|---|---|---|
| Landing | `/` | Live tour of real Bengaluru routes on a night map, tilting fare ticket, quick facts, how-it-works story, fare calculator on the live rates, driver section, footer |
| Our story | `/story` | Why Delta exists, a day in the city, what we believe, what the mark means |
| Shared trip | `/share/<token>` | What a trusted contact sees from a share link |
| Log in / Sign up | `/login`, `/signup` | Email or Google; new Google users choose a role once on `/onboarding` |

## Delta Prime (premium shared commutes)

For senior professionals living in premium residences: one premium car from home to the office, shared with **at most two** other verified members going the same way.

- **Apply** (Prime tab): title, seniority, company, industry, home hub, interests, and consent to show name, title and company to co-riders (never phone or email). Senior roles are auto-approved when `PRIME_AUTO_APPROVE=on`; otherwise an admin reviews in **Admin → Prime**.
- **Match**: choose hub, office and departure. Rides from the same hub within ±20 min whose drop-offs are on the way (small detour, same direction) are ranked by time fit, detour and like-mindedness (same industry, shared interests), with the reasons shown.
- **Price**: one seat ≈ 1.2× the regular fare for your route (vs 2.5× for a private premium car); the chauffeur earns every seat. Locked when you book.
- **Ride**: a premium driver is assigned 10 min before departure → arrives at the hub → everyone boards → drop-offs in route order, live on the map. Premium drivers get a Prime card in their cockpit with each step.
- **Why it isn't just a feature**: the whole Prime fleet is premium and operates only where premium members live; members are verified so co-riders are predictable.

## Cancellation fee

Cancelling is free until the driver has **arrived** or has **driven at least 1.5 km towards the rider** (measured from the tracked path since they accepted). After that, the rider pays **20% of the fare**, or 20% of the seat price for a Prime seat (the car waiting at the hub counts as arrived). The rider sees the exact fee before confirming, and the driver keeps it: it shows in their Earnings and on the trip details. A driver cancelling never charges the rider. Tune with `CANCEL_FEE_PERCENT` and `CANCEL_FREE_KM`.

## Rider app

| Tab | Path | What's there |
|---|---|---|
| **Ride** | `/passenger/dashboard` (same as `/passenger/book`) | Map-first booking: your location as pickup, place search, tap the map, swap ends, saved and recent places, itemised fare, "Find driver" |
| Live ride | `/passenger/ride/<id>` | Matching radar and countdown → driver card, live marker and ETA, "has arrived" alert, Call / Chat / SMS, Safety & share, 112, cancel |
| **Activity** | `/passenger/activity` | Past trips with filters, totals, "Book again" |
| Trip details | `/passenger/trips/<id>` | Date and time, driver and car, final fare, real ride time, timeline, driven path, chat transcript, "Get help" |
| **Account** | `/passenger/account` | Activity numbers, profile, saved places, safety (trusted contacts), appearance, default map, help, Support |
| Support | `/passenger/support` | Report a problem, follow its status live, reply or close |

## Driver app

| Tab | Path | What's there |
|---|---|---|
| **Drive** | `/driver/dashboard` | Night cockpit: slide to go online, location status, settings. A new request takes over any screen with a mini map, countdown, chime and vibration |
| Active trip | `/driver/ride/<id>` | ETA to pickup, "Navigate in Google Maps", slide **Arrived** (rider is notified) → slide **Start** → slide **Complete**, Call / Chat / SMS |
| **Earnings** | `/driver/earnings` | 7-day chart, today's total, recent trips (each opens trip details) |
| **Account** | `/driver/account` | Availability, completed trips and earnings, profile and vehicle, trusted contacts, request sound, location source (Device / Demo), Support |

**Demo location source:** with *Account → Location source → Demo*, the car starts at a Bengaluru point and drives itself about 150 m every 6 s toward the pickup, then the drop-off. Use it when real GPS isn't available.

## Design language

- **Map-first.** On ride screens the map is the stage and the controls sit on a sheet (left on desktop, sliding up on phones).
- **Brand.** The mark is a "D" with a road winding through it; the wordmark is DELTΛ with an open, forward-pointing A; the tagline is *Move smarter*. Δ (delta, the symbol for change) shows up in map pins and progress steps.
- **Themes.** Light, Dark (grey or AMOLED black) or System, from the appearance button or Account. Riders start on System, drivers on Dark. All colours come from CSS variables in `frontend/src/index.css`, so every component and map follows the theme.
- **Type.** Geist for the interface, *Instrument Serif* italic for personality, Geist Mono for numbers and plates.
- **Colour.** Ink and paper, Delta blue `#2F5BFF` for action, lime `#D7FF3C` for anything live (on dark surfaces only). Muted text meets WCAG AA contrast in every theme.
- **Safe interactions.** Going online, arriving, starting and completing trips are slide-to-confirm (Enter for keyboard users).
- **Motion** is short and turned off for people who ask their device for reduced motion.
- **Responsive.** Every page is checked at phone width (375 px); large screens use the extra width instead of leaving it empty.

## Maps

- **Delta map** (default, no key): Leaflet + OpenStreetMap tiles, live markers, searching radar, tap-to-pick, driven path. For heavy production use, switch the tile server in `LiveMap.jsx` to a commercial provider.
- **Google Maps** switch on every map: without a key it's Google's public embed (a route view); with `VITE_GOOGLE_MAPS_BROWSER_KEY` it becomes an interactive Google map with live markers, the road route and Google's ETA.
- **Place search:** Google suggestions with a browser key, otherwise OpenStreetMap (Photon). "Choose on map" works for places no search knows, like a hostel gate.
- **Your location** is read once with permission and turned into an address by OpenStreetMap's Nominatim. That sends the coordinates to that service.
