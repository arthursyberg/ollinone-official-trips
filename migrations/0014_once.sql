-- What each User added lately, by the key that their page sent with it. A page
-- that got no answer sends it again with the same key, and gets this one.
CREATE TABLE once (
    user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    -- Where it was sent. The same key at another address is something else.
    address text NOT NULL,
    key uuid NOT NULL,
    -- The Trip it was added to, or none for a Trip that was made.
    trip_id uuid REFERENCES trips ON DELETE CASCADE,
    -- Its id. It may be gone by now, and then it must not come back.
    added uuid NOT NULL,
    -- src/erasing.rs erases this after a while.
    sent_at timestamptz NOT NULL,
    PRIMARY KEY (user_id, address, key)
);

CREATE INDEX once_trip_id ON once (trip_id);
CREATE INDEX once_sent_at ON once (sent_at);
