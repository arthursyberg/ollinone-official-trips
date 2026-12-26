-- Which photos someone chose for the letters of the Trip's name, by their
-- place among them. Trips itself chooses for a Trip that has none.
ALTER TABLE entries
    ADD in_letters integer,
    ADD CONSTRAINT only_photos_are_in_letters CHECK (in_letters IS NULL OR photo IS NOT NULL);
