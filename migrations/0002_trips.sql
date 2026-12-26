CREATE TABLE trips (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Counts up, so it tells which of two Trips was made later.
    made bigint GENERATED ALWAYS AS IDENTITY,
    owner_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    name text NOT NULL,
    -- The date of Day 1. A Trip may have none.
    starts_on date,
    -- The Look, by the names in src/look.rs.
    colors text NOT NULL,
    background text NOT NULL
);

CREATE INDEX trips_owner_id ON trips (owner_id);

-- A Trip has at least one. What belongs to a Day hangs on its `id`, which
-- stays the same while its number and date change.
CREATE TABLE days (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    -- Only the order counts, as there may be gaps. A Day's number and date are
    -- worked out from it when they are asked for.
    position integer NOT NULL,
    UNIQUE (trip_id, position) DEFERRABLE
);
