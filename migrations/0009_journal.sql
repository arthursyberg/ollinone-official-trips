-- What a Stop's entries refer to, below.
ALTER TABLE stops ADD UNIQUE (id, day_id);

-- The Journal: one row for each note and each photo.
CREATE TABLE entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    -- Entries on one Day are in the order they were added.
    made bigint GENERATED ALWAYS AS IDENTITY,
    -- Every entry has one, so a Day with entries can't be deleted.
    day_id uuid NOT NULL REFERENCES days,
    stop_id uuid,
    -- None once User Deletion erased whoever added it.
    author_id text REFERENCES users ON DELETE SET NULL,
    -- What a note says. What a photo shows, in words, which may be empty.
    text text NOT NULL,
    -- The id of a Town in the list that ships with Trips, or none.
    town integer,
    -- What its files are called in the Trip's folder (src/routes/photos.rs).
    -- None for a note.
    photo uuid UNIQUE,
    width integer,
    height integer,
    CONSTRAINT a_photo_has_a_size CHECK (num_nulls(photo, width, height) IN (0, 3)),
    -- An entry is on the Day of its Stop: it moves along with it, and stays
    -- where it is when the Stop is deleted. An Idea has no Day, so a Stop must
    -- lose its entries before it becomes one.
    FOREIGN KEY (stop_id, day_id) REFERENCES stops (id, day_id)
        ON UPDATE CASCADE ON DELETE SET NULL (stop_id)
);

CREATE INDEX entries_trip_id ON entries (trip_id);
CREATE INDEX entries_day_id ON entries (day_id);
CREATE INDEX entries_stop_id ON entries (stop_id);
CREATE INDEX entries_author_id ON entries (author_id);
