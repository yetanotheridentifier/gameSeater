-- Table plans (FR-TP-1 to 7). Every save is a new row: the latest is the plan as whoever manages the night
-- last left it, and the latest published one is what members see. A row never changes once saved, but for
-- `retired_at`: unlocking the night retires its plans, since responses can change from then on, and a
-- retired plan is history only.
--
-- `plan_json` is `[{"gameId", "playerIds": [...]}]`: IDs only, never a name, so a player who deletes
-- themself leaves no name behind. `score_json` is the optimiser's score of it, which nobody but the
-- database's owner can read.
--
-- `seq` gives the order of saving, which a clock could not when two arrive together.
CREATE TABLE plans (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE CHECK (length(id) = 36),
  night_id TEXT NOT NULL REFERENCES nights (id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES players (id),
  plan_json TEXT NOT NULL CHECK (json_valid(plan_json)),
  score_json TEXT NOT NULL CHECK (json_valid(score_json)),
  published INTEGER NOT NULL CHECK (published IN (0, 1)),
  created_at TEXT NOT NULL,
  retired_at TEXT
) STRICT;

-- For finding a night's latest plans, and deleting them with it, without a full scan.
CREATE INDEX plans_by_night ON plans (night_id, seq);
