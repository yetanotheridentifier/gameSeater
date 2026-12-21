-- Responses to a night (FR-RP-1 to 6): whether each player is coming, and the games they ranked, in
-- order, with the ones they can teach. Both tables go with their night, by the purge or by hand.
--
-- A player who leaves the group keeps their rows: everything that reads responses joins to current
-- members, so they show again if the player comes back. A player who deletes themself takes them along.
CREATE TABLE responses (
  night_id TEXT NOT NULL REFERENCES nights (id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players (id),
  attendance TEXT NOT NULL CHECK (attendance IN ('yes', 'maybe', 'no')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (night_id, player_id)
) STRICT;

-- For deleting a player's responses without a full scan.
CREATE INDEX responses_by_player ON responses (player_id);

-- One ranked game of one response. Each player's ranks run from 1 with no gaps or ties. The Worker holds
-- that, not a UNIQUE index: closing up the ranks after a withdrawn game moves several rows in one UPDATE,
-- which SQLite would refuse part way.
CREATE TABLE preferences (
  night_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  suggestion_id TEXT NOT NULL REFERENCES suggestions (id) ON DELETE CASCADE,
  rank INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 30),
  can_teach INTEGER NOT NULL CHECK (can_teach IN (0, 1)),
  PRIMARY KEY (night_id, player_id, suggestion_id),
  FOREIGN KEY (night_id, player_id) REFERENCES responses (night_id, player_id) ON DELETE CASCADE
) STRICT;

-- For finding everyone who ranked a game, when it is withdrawn or deleted.
CREATE INDEX preferences_by_suggestion ON preferences (suggestion_id);
