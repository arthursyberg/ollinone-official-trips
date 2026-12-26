-- When the Owner deleted the Trip, which they can bring back for 30 days.
ALTER TABLE trips ADD COLUMN deleted_at timestamptz;

CREATE INDEX trips_deleted_at ON trips (deleted_at) WHERE deleted_at IS NOT NULL;

-- User Deletion passes a shared Trip on and erases the rest, in src/erasing.rs.
-- A Trip it overlooked must stop it, and never go along unnoticed.
ALTER TABLE trips DROP CONSTRAINT trips_owner_id_fkey;
ALTER TABLE trips ADD FOREIGN KEY (owner_id) REFERENCES users ON DELETE RESTRICT;

-- As before, but nobody sees a deleted Trip, not even its Owner.
CREATE OR REPLACE VIEW trip_people AS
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
WHERE trips.deleted_at IS NULL
    AND (users.id = trips.owner_id OR shares.role IS NOT NULL OR trips.shared_with_everyone);
