-- The Postcards that someone changed. A Town of which nobody has one shows an
-- untouched card, which is stored nowhere.
CREATE TABLE postcards (
    id uuid PRIMARY KEY,
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    -- Those from one Town are in the order they were made.
    made bigint GENERATED ALWAYS AS IDENTITY,
    -- The id of a Town in the list that ships with Trips. The card stays when
    -- the Trip no longer goes there.
    town integer NOT NULL,
    -- None once User Deletion erased whoever it is from.
    author_id text REFERENCES users ON DELETE SET NULL,
    message text NOT NULL,
    -- Whom it is to: only words, and nobody's id or address.
    addressee text NOT NULL
);

CREATE INDEX postcards_trip_id ON postcards (trip_id);
CREATE INDEX postcards_author_id ON postcards (author_id);

-- The photos on the front of each. One that is removed from the Journal is
-- gone from the card too, and leaves the others.
CREATE TABLE postcard_photos (
    postcard_id uuid NOT NULL REFERENCES postcards ON DELETE CASCADE,
    entry_id uuid NOT NULL REFERENCES entries ON DELETE CASCADE,
    place integer NOT NULL,
    PRIMARY KEY (postcard_id, entry_id)
);

CREATE INDEX postcard_photos_entry_id ON postcard_photos (entry_id);
