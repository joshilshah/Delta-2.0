-- =====================================================================
-- Cancellation fee.
-- A rider who cancels after the driver has arrived, or has already driven at least 1.5 km towards them, pays
-- 20% of the fare (regular rides) or of the seat price (Delta Prime). The chauffeur keeps the fee.
-- The backend works out the fee from the driver's tracked path; the database records it with the cancellation.
-- Safe to run more than once.
-- =====================================================================

alter table public.rides add column if not exists cancellation_fee numeric(10, 2) not null default 0
  check (cancellation_fee >= 0);
alter table public.prime_bookings add column if not exists cancellation_fee numeric(10, 2) not null default 0
  check (cancellation_fee >= 0);
-- Where the Prime chauffeur was when the trip was assigned (to measure how far they have driven to the hub).
alter table public.prime_trips add column if not exists driver_start_latitude double precision
  check (driver_start_latitude between -90 and 90);
alter table public.prime_trips add column if not exists driver_start_longitude double precision
  check (driver_start_longitude between -180 and 180);

-- cancel_ride gains the fee. Only a rider cancelling an accepted ride can be charged; the fee can't exceed the fare.
drop function if exists public.cancel_ride(uuid, text, uuid);
drop function if exists public.cancel_ride(uuid, text, uuid, numeric);
create function public.cancel_ride(p_ride_id uuid, p_actor_role text, p_actor_id uuid, p_fee numeric default 0)
returns jsonb
language plpgsql as $$
declare v_ride public.rides; v_fee numeric(10, 2) := 0;
begin
  select * into v_ride from public.rides where id = p_ride_id for update;
  if not found then raise exception 'RIDE_NOT_FOUND'; end if;

  if p_actor_role = 'passenger' then
    if v_ride.passenger_id <> p_actor_id then raise exception 'NOT_PARTICIPANT'; end if;
  elsif p_actor_role = 'driver' then
    if v_ride.driver_id is distinct from p_actor_id then raise exception 'NOT_PARTICIPANT'; end if;
  else
    raise exception 'NOT_PARTICIPANT';
  end if;

  if v_ride.status = 'cancelled' and v_ride.cancelled_by = p_actor_role then
    return to_jsonb(v_ride);                         -- idempotent
  end if;
  if v_ride.status not in ('requested', 'searching', 'accepted')
     or (p_actor_role = 'driver' and v_ride.status <> 'accepted') then
    raise exception 'INVALID_TRANSITION';
  end if;

  if p_actor_role = 'passenger' and v_ride.status = 'accepted' then
    v_fee := least(greatest(coalesce(p_fee, 0), 0), v_ride.estimated_fare);
  end if;

  update public.ride_offers set status = 'cancelled', responded_at = now()
   where ride_id = p_ride_id and status = 'pending';
  update public.rides
     set status = 'cancelled', cancelled_by = p_actor_role, cancelled_at = now(), cancellation_fee = v_fee
   where id = p_ride_id returning * into v_ride;
  return to_jsonb(v_ride);
end $$;

revoke all on function public.cancel_ride(uuid, text, uuid, numeric) from public, anon, authenticated;
grant execute on function public.cancel_ride(uuid, text, uuid, numeric) to service_role;
