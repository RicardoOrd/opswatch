-- The switch that opens and closes registration (identity module, OW-061, R-09): one row, read on every registration, so
-- that closing it is an UPDATE with effect at once and no restart. It lives here and not in a property because a property
-- needs a restart and install.sh overwrites opswatch.env: registration would open again on its own at the next install.
-- A missing row counts as closed. Additive: an instance of an earlier version that lives next to this one during a
-- deployment does not know the table, and registers as before.
CREATE TABLE registration_settings (
    id                smallint PRIMARY KEY DEFAULT 1,
    registration_open boolean  NOT NULL,
    -- The only row there can be
    CONSTRAINT ck_registration_settings_single CHECK (id = 1)
);
INSERT INTO registration_settings (registration_open) VALUES (true);
