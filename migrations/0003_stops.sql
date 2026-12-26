CREATE TABLE stops (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    -- None for an Idea. What removes a Day first sends its Stops to the Ideas.
    day_id uuid REFERENCES days,
    -- Its place among everything on its Day, or among the Ideas. src/order.rs
    -- is what sets it.
    position integer NOT NULL,
    name text NOT NULL,
    -- As the clocks there show it.
    time time,
    note text NOT NULL,
    skipped boolean NOT NULL DEFAULT false,
    CONSTRAINT an_idea_is_not_skipped CHECK (day_id IS NOT NULL OR NOT skipped)
);

CREATE INDEX stops_trip_id ON stops (trip_id);
CREATE INDEX stops_day_id ON stops (day_id);
