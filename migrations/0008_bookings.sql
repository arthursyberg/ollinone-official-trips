CREATE TABLE bookings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    made bigint GENERATED ALWAYS AS IDENTITY,
    kind text NOT NULL CHECK (kind IN ('flight', 'train', 'stay', 'car', 'restaurant', 'ticket')),
    name text NOT NULL,
    -- Real dates, which stay when the Trip moves, and times as the clocks
    -- there show them. The time zone is the Town's.
    starts_on date NOT NULL,
    start_time time,
    ends_on date,
    end_time time CHECK (ends_on IS NOT NULL OR end_time IS NULL),
    -- Where it starts, or all of it is, and where it ends if that is elsewhere.
    address text NOT NULL,
    town integer,
    end_address text NOT NULL,
    end_town integer,
    -- Only for the Owner, Editors and Travelers, as are the files below.
    confirmation text NOT NULL,
    -- The date Day 1 had when someone last said that the dates above are
    -- right. How far that is from today's Day 1 is how far the plan moved.
    -- A Day added or removed before a Booking counts too.
    day_one date,
    -- Someone said that it is right outside the Trip's dates.
    outside_is_right boolean NOT NULL DEFAULT false
);

CREATE INDEX bookings_trip_id ON bookings (trip_id);

-- The two ends of a Booking, each on the Day that has its date.
CREATE TABLE moments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    booking_id uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
    which text NOT NULL CHECK (which IN ('start', 'end')),
    -- None while no Day of the Trip has its date. src/order.rs sets this and
    -- the position, which counts among the Stops on that Day.
    day_id uuid REFERENCES days,
    position integer NOT NULL DEFAULT 0,
    -- What it is sorted by. An end never comes before its start, though a
    -- flight west may land earlier by the clock.
    time time,
    UNIQUE (booking_id, which)
);

CREATE INDEX moments_trip_id ON moments (trip_id);
CREATE INDEX moments_day_id ON moments (day_id);

-- Which Travelers a Booking is for. Whoever is no Traveler any more goes from here too.
CREATE TABLE booking_travelers (
    booking_id uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
    trip_id uuid NOT NULL,
    user_id text NOT NULL,
    PRIMARY KEY (booking_id, user_id),
    FOREIGN KEY (trip_id, user_id) REFERENCES travelers ON DELETE CASCADE
);

CREATE INDEX booking_travelers_traveler ON booking_travelers (trip_id, user_id);

-- What is in the Trip's folder in file storage, named by this id.
CREATE TABLE booking_files (
    id uuid PRIMARY KEY,
    booking_id uuid NOT NULL REFERENCES bookings ON DELETE CASCADE,
    added bigint GENERATED ALWAYS AS IDENTITY,
    name text NOT NULL,
    -- Its media type, by what is in it.
    type text NOT NULL,
    size bigint NOT NULL
);

CREATE INDEX booking_files_booking_id ON booking_files (booking_id);
