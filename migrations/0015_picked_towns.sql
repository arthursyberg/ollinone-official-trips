-- Whether someone picked the Town, also that there is none. Trips works any
-- other one out from the address, and again when the address changes.
ALTER TABLE stops ADD COLUMN town_picked boolean NOT NULL DEFAULT false;
ALTER TABLE bookings
    ADD COLUMN town_picked boolean NOT NULL DEFAULT false,
    ADD COLUMN end_town_picked boolean NOT NULL DEFAULT false;

-- Without an address, only a person can have said it. With one, nobody knows by now.
UPDATE stops SET town_picked = true WHERE address = '' AND town IS NOT NULL;
UPDATE bookings SET town_picked = true WHERE address = '' AND town IS NOT NULL;
UPDATE bookings SET end_town_picked = true WHERE end_address = '' AND end_town IS NOT NULL;
