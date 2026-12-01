-- =====================================================================
-- Ride PINs: the rider shows a 4-digit PIN; the driver enters it to start the trip (proves the right person got in).
-- Regular rides: one PIN per ride, kept in its own table that browsers can never read (the driver's app must not see it).
-- Delta Prime: one PIN per seat (prime_bookings is already backend-only); the chauffeur checks each rider in with it.
-- Safe to run more than once.
-- =====================================================================

create table if not exists public.ride_pins (
  ride_id     uuid primary key references public.rides (id) on delete cascade,
  pin         text not null default lpad((floor(random() * 10000))::int::text, 4, '0') check (pin ~ '^\d{4}$'),
  attempts    integer not null default 0 check (attempts >= 0),
  created_at  timestamptz not null default now()
);
alter table public.ride_pins enable row level security;            -- no policies: no browser access at all
revoke all on public.ride_pins from public, anon, authenticated;
grant all on public.ride_pins to service_role;

-- The ride's PIN (created on first use).
create or replace function public.ride_pin(p_ride_id uuid)
returns text
language plpgsql as $$
declare v_pin text;
begin
  insert into public.ride_pins (ride_id) values (p_ride_id) on conflict (ride_id) do nothing;
  select pin into v_pin from public.ride_pins where ride_id = p_ride_id;
  return v_pin;
end $$;

-- Start a ride only with the rider's PIN. Wrong PINs are counted (and kept: this returns an error instead of raising
-- one, so the count isn't rolled back); after 10 wrong tries the PIN is locked.
create or replace function public.start_ride_with_pin(p_ride_id uuid, p_driver_id uuid, p_pin text)
returns jsonb
language plpgsql as $$
declare v_ride public.rides; v_pin public.ride_pins;
begin
  select * into v_ride from public.rides where id = p_ride_id for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;
  if v_ride.driver_id is distinct from p_driver_id then raise exception 'NOT_ASSIGNED_DRIVER'; end if;
  if v_ride.status <> 'accepted' then raise exception 'INVALID_TRANSITION'; end if;

  insert into public.ride_pins (ride_id) values (p_ride_id) on conflict (ride_id) do nothing;
  select * into v_pin from public.ride_pins where ride_id = p_ride_id for update;
  if v_pin.attempts >= 10 then return jsonb_build_object('error', 'RIDE_PIN_LOCKED'); end if;
  if p_pin is null or p_pin = '' then return jsonb_build_object('error', 'RIDE_PIN_REQUIRED'); end if;
  if p_pin <> v_pin.pin then
    update public.ride_pins set attempts = attempts + 1 where ride_id = p_ride_id;
    return jsonb_build_object('error', 'RIDE_PIN_INCORRECT');
  end if;

  update public.rides set status = 'in_progress', started_at = now()
   where id = p_ride_id returning * into v_ride;
  return jsonb_build_object('ride', to_jsonb(v_ride));
end $$;

revoke all on function public.ride_pin(uuid) from public, anon, authenticated;
revoke all on function public.start_ride_with_pin(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.ride_pin(uuid) to service_role;
grant execute on function public.start_ride_with_pin(uuid, uuid, text) to service_role;

-- Delta Prime: a boarding PIN per seat.
alter table public.prime_bookings add column if not exists board_pin text
  default lpad((floor(random() * 10000))::int::text, 4, '0');
alter table public.prime_bookings add column if not exists board_pin_attempts integer not null default 0;
