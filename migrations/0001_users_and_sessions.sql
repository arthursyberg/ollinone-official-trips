-- Everyone who has opened Trips. `id` is the Hub's own id for the User, which
-- never changes; the username is only for display. Whatever a User alone owns
-- cascades from here, so User Deletion erases it.
CREATE TABLE users (
    id text PRIMARY KEY,
    username text NOT NULL,
    first_opened_at timestamptz NOT NULL
);

-- One row for each browser signed in to Trips.
CREATE TABLE sessions (
    -- SHA-256 of what the browser's cookie holds.
    id bytea PRIMARY KEY,
    user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    -- Works once: each renewal at the Hub replaces it.
    refresh_token text NOT NULL,
    -- The last one, which signing out everywhere hands back to the Hub.
    id_token text NOT NULL,
    -- When the access token runs out, and the Hub has to be asked again.
    renew_at timestamptz NOT NULL
);

CREATE INDEX sessions_user_id ON sessions (user_id);
