-- =====================================================================
-- DELTA PRIME: premium shared commutes for senior professionals.
-- Verified members share a premium car (max 3) from premium residential "hubs" to their offices,
-- matched by departure time, route and like-mindedness. Safe to run on a project with migrations 1-7.
--
-- Same security model as before: browsers may read only their own membership and the hub list;
-- every write goes through the backend (service_role), which authorises it.
-- =====================================================================

-- ---------- drivers: a premium tier (premium car, Prime trips) ----------
alter table public.drivers add column if not exists tier text not null default 'standard';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'drivers_tier_check') then
    alter table public.drivers add constraint drivers_tier_check check (tier in ('standard', 'premium'));
  end if;
end $$;

-- ---------- prime_hubs: premium residential complexes that act as shared pickup points ----------
create table if not exists public.prime_hubs (
  id         text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  name       text not null,
  area       text not null,
  latitude   double precision not null check (latitude  between -90  and 90),
  longitude  double precision not null check (longitude between -180 and 180),
  active     boolean not null default true
);
insert into public.prime_hubs (id, name, area, latitude, longitude) values
  ('prestige-shantiniketan', 'Prestige Shantiniketan', 'Whitefield',        12.9915, 77.7286),
  ('embassy-lake-terraces',  'Embassy Lake Terraces',  'Hebbal',            13.0433, 77.5915),
  ('brigade-gateway',        'Brigade Gateway',        'Malleshwaram West', 13.0127, 77.5550),
  ('adarsh-palm-retreat',    'Adarsh Palm Retreat',    'Bellandur',         12.9370, 77.6900),
  ('raheja-residency',       'Raheja Residency',       'Koramangala',       12.9279, 77.6271),
  ('kingfisher-towers',      'Kingfisher Towers',      'UB City, CBD',      12.9719, 77.5967)
on conflict (id) do nothing;

-- ---------- prime_members: the verified-membership application ----------
create table if not exists public.prime_members (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  designation   text not null check (char_length(designation) between 2 and 80),
  seniority     text not null check (seniority in ('cxo', 'founder', 'vp', 'director', 'senior_manager', 'other')),
  company       text not null check (char_length(company) between 1 and 80),
  industry      text not null check (char_length(industry) between 2 and 40),
  linkedin_url  text check (linkedin_url is null or linkedin_url ~ '^https://(www\.)?linkedin\.com/'),
  home_hub_id   text references public.prime_hubs (id),
  interests     text[] not null default '{}',
  applied_at    timestamptz not null default now(),
  reviewed_at   timestamptz,
  reviewed_by   uuid references public.profiles (id) on delete set null,
  review_note   text check (review_note is null or char_length(review_note) <= 300)
);
create index if not exists prime_members_status_idx on public.prime_members (status, applied_at);

-- ---------- prime_trips: one premium car leaving a hub at a set time (max 3 seats) ----------
create table if not exists public.prime_trips (
  id                     uuid primary key default gen_random_uuid(),
  hub_id                 text not null references public.prime_hubs (id),
  destination_label      text not null check (char_length(destination_label) between 1 and 300),
  destination_latitude   double precision not null check (destination_latitude  between -90  and 90),
  destination_longitude  double precision not null check (destination_longitude between -180 and 180),
  departure_at           timestamptz not null,
  status                 text not null default 'forming'
                         check (status in ('forming', 'confirmed', 'boarding', 'in_progress', 'completed', 'cancelled')),
  seats_total            int not null default 3 check (seats_total between 1 and 3),
  standard_fare          numeric(10, 2) not null check (standard_fare >= 0),
  seat_price             numeric(10, 2) not null check (seat_price >= 0),
  driver_id              uuid references public.drivers (id),
  created_by             uuid references public.profiles (id) on delete set null,
  is_demo                boolean not null default false,
  created_at             timestamptz not null default now(),
  confirmed_at           timestamptz,
  boarded_at             timestamptz,
  started_at             timestamptz,
  completed_at           timestamptz,
  cancelled_at           timestamptz
);
create index if not exists prime_trips_hub_time_idx on public.prime_trips (hub_id, departure_at) where status in ('forming', 'confirmed');
create index if not exists prime_trips_status_idx on public.prime_trips (status, departure_at);
-- A driver runs at most one Prime trip at a time.
create unique index if not exists prime_trips_one_active_per_driver
  on public.prime_trips (driver_id) where status in ('confirmed', 'boarding', 'in_progress');

-- ---------- prime_bookings: a member's seat on a trip ----------
create table if not exists public.prime_bookings (
  id                  uuid primary key default gen_random_uuid(),
  trip_id             uuid not null references public.prime_trips (id) on delete cascade,
  user_id             uuid not null references public.profiles (id) on delete cascade,
  status              text not null default 'booked' check (status in ('booked', 'onboard', 'dropped', 'cancelled')),
  dropoff_label       text not null check (char_length(dropoff_label) between 1 and 300),
  dropoff_latitude    double precision not null check (dropoff_latitude  between -90  and 90),
  dropoff_longitude   double precision not null check (dropoff_longitude between -180 and 180),
  seat_price          numeric(10, 2) not null check (seat_price >= 0),
  created_at          timestamptz not null default now(),
  dropped_at          timestamptz,
  cancelled_at        timestamptz
);
create index if not exists prime_bookings_trip_idx on public.prime_bookings (trip_id);
create index if not exists prime_bookings_user_idx on public.prime_bookings (user_id, created_at desc);
-- One live Prime seat per member at a time (no double booking).
create unique index if not exists prime_bookings_one_active_per_user
  on public.prime_bookings (user_id) where status in ('booked', 'onboard');

-- ---------- prime_join_trip: take a seat atomically (never more than seats_total) ----------
create or replace function public.prime_join_trip(
  p_trip_id uuid, p_user_id uuid, p_label text, p_lat double precision, p_lng double precision, p_seat_price numeric)
returns jsonb
language plpgsql as $$
declare
  v_trip    public.prime_trips;
  v_booking public.prime_bookings;
  v_taken   int;
begin
  select * into v_trip from public.prime_trips where id = p_trip_id for update;
  if not found then raise exception 'PRIME_TRIP_NOT_FOUND'; end if;
  if v_trip.status not in ('forming', 'confirmed') or v_trip.departure_at < now() - interval '2 minutes' then
    raise exception 'PRIME_TRIP_CLOSED';
  end if;
  select * into v_booking from public.prime_bookings
   where trip_id = p_trip_id and user_id = p_user_id and status in ('booked', 'onboard');
  if found then return to_jsonb(v_booking); end if;                 -- idempotent
  select count(*) into v_taken from public.prime_bookings where trip_id = p_trip_id and status in ('booked', 'onboard');
  if v_taken >= v_trip.seats_total then raise exception 'PRIME_TRIP_FULL'; end if;
  begin
    insert into public.prime_bookings (trip_id, user_id, dropoff_label, dropoff_latitude, dropoff_longitude, seat_price)
    values (p_trip_id, p_user_id, p_label, p_lat, p_lng, p_seat_price)
    returning * into v_booking;
  exception when unique_violation then
    raise exception 'PRIME_ALREADY_BOOKED';
  end;
  return to_jsonb(v_booking);
end $$;
revoke all on function public.prime_join_trip(uuid, uuid, text, double precision, double precision, numeric) from public, anon, authenticated;
grant execute on function public.prime_join_trip(uuid, uuid, text, double precision, double precision, numeric) to service_role;

-- ---------- Row Level Security ----------
alter table public.prime_hubs     enable row level security;
alter table public.prime_members  enable row level security;
alter table public.prime_trips    enable row level security;
alter table public.prime_bookings enable row level security;
grant all on public.prime_hubs, public.prime_members, public.prime_trips, public.prime_bookings to service_role;
revoke all on public.prime_hubs, public.prime_members, public.prime_trips, public.prime_bookings from anon, authenticated;
grant select on public.prime_hubs, public.prime_members to authenticated;

drop policy if exists prime_hubs_read on public.prime_hubs;
create policy prime_hubs_read on public.prime_hubs for select to authenticated using (active);
drop policy if exists prime_members_read_own on public.prime_members;
create policy prime_members_read_own on public.prime_members for select to authenticated using (user_id = (select auth.uid()));
-- prime_trips / prime_bookings: no browser access at all; co-rider details are released by the backend only.
