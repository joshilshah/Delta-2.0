-- Delta: live trip links for Delta Prime seats.
-- A trip_shares row now points at either a regular ride or one rider's Prime seat (prime_bookings), never both.
-- Same rules as ride links: only a hash of the token is stored, links expire, and the rider can turn them off.

alter table public.trip_shares alter column ride_id drop not null;
alter table public.trip_shares add column if not exists prime_booking_id uuid references public.prime_bookings (id) on delete cascade;

alter table public.trip_shares drop constraint if exists trip_shares_one_target;
alter table public.trip_shares add constraint trip_shares_one_target check (num_nonnulls(ride_id, prime_booking_id) = 1);

create index if not exists trip_shares_prime_booking_idx on public.trip_shares (prime_booking_id);
