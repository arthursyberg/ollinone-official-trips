-- Everyone on the Hub may look at the Trip, those who join later too.
ALTER TABLE trips ADD COLUMN shared_with_everyone boolean NOT NULL DEFAULT false;

-- The Users an Owner named. Someone who loses access has no row, so nothing
-- here widens or comes back by itself.
CREATE TABLE shares (
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('editor', 'viewer')),
    -- When the Owner named them, and when they got the role they have now.
    since timestamptz NOT NULL,
    role_since timestamptz NOT NULL,
    PRIMARY KEY (trip_id, user_id)
);

CREATE INDEX shares_user_id ON shares (user_id);

-- Who is going. Only someone who can see the Trip may have a row.
CREATE TABLE travelers (
    trip_id uuid NOT NULL REFERENCES trips ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    PRIMARY KEY (trip_id, user_id)
);

CREATE INDEX travelers_user_id ON travelers (user_id);

-- Everyone who can see each Trip, with their role: the one place that works
-- it out. Whatever asks who may do what asks this. A User who is missing here
-- but still in `users` lost their access or never had it.
CREATE VIEW trip_people AS
SELECT
    trips.id AS trip_id,
    users.id AS user_id,
    CASE
        WHEN users.id = trips.owner_id THEN 'owner'
        ELSE coalesce(shares.role, 'viewer')
    END AS role,
    -- Not set for the Owner, or for someone who sees it only because everyone does.
    shares.since,
    shares.role_since,
    EXISTS (
        SELECT FROM travelers WHERE travelers.trip_id = trips.id AND travelers.user_id = users.id
    ) AS traveling
FROM trips
CROSS JOIN users
LEFT JOIN shares ON shares.trip_id = trips.id AND shares.user_id = users.id
WHERE users.id = trips.owner_id OR shares.role IS NOT NULL OR trips.shared_with_everyone;
