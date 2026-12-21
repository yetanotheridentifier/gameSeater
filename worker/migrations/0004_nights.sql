-- Game nights (FR-GN-1 to 6). Times are UTC ISO 8601 with milliseconds, as in 0002_players.sql. The
-- lists and the purge compare `starts_at_utc` as text, so the CHECK holds it to that one form.
--
-- A night is deleted for good 3 months after it starts (docs/operations.md), so every table that
-- refers to nights must say ON DELETE CASCADE; worker/src/nights.test.ts fails on one that does not.
CREATE TABLE nights (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  group_id TEXT NOT NULL REFERENCES groups (id),
  organiser_id TEXT NOT NULL REFERENCES players (id),
  starts_at_utc TEXT NOT NULL CHECK (starts_at_utc GLOB '????-??-??T??:??:??.???Z'),
  tz TEXT NOT NULL CHECK (length(tz) BETWEEN 1 AND 64),
  location TEXT NOT NULL CHECK (length(location) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX nights_by_group ON nights (group_id, starts_at_utc);
