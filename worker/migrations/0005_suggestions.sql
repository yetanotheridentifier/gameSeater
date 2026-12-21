-- Games suggested for a night (FR-GS-1 to 4). Times are UTC ISO 8601, as in 0002_players.sql.
--
-- Withdrawing a game sets `withdrawn_at` and keeps the row, so a saved plan that refers to the game can
-- still name it. Everything that lists, counts or changes games reads live rows only (`withdrawn_at` is
-- NULL). The rows go with their night, by the purge or by hand.
--
-- `min_players` and `max_players` are NULL while they follow `preferred_players` (one either side:
-- `playerRange` in packages/core/src/suggestions.ts).
CREATE TABLE suggestions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  night_id TEXT NOT NULL REFERENCES nights (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  name_key TEXT NOT NULL CHECK (length(name_key) > 0),
  preferred_players INTEGER NOT NULL CHECK (preferred_players BETWEEN 2 AND 30),
  min_players INTEGER CHECK (min_players BETWEEN 2 AND preferred_players),
  max_players INTEGER CHECK (max_players BETWEEN preferred_players AND 30),
  suggested_by TEXT NOT NULL REFERENCES players (id),
  created_at TEXT NOT NULL,
  withdrawn_at TEXT
) STRICT;

-- One live game of each name on a night (FR-GS-3), however many requests arrive at once. A withdrawn
-- game is not in the index, so its name is free again.
CREATE UNIQUE INDEX suggestions_by_name ON suggestions (night_id, name_key) WHERE withdrawn_at IS NULL;

-- For the night's list in order, and so that deleting a night finds its games without a full scan.
CREATE INDEX suggestions_by_night ON suggestions (night_id, created_at, id);
