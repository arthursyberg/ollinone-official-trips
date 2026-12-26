-- As someone wrote or pasted it, or empty.
ALTER TABLE stops ADD COLUMN address text NOT NULL DEFAULT '';
-- The id of a Town in the list that ships with Trips (towns/), or none. The
-- list never loses one.
ALTER TABLE stops ADD COLUMN town integer;
