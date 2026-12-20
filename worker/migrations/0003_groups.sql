-- Groups (FR-GR-1 to 5). Codes are 16 random base32 characters (80 bits); the database holds only
-- their SHA-256, as 64 hex digits (docs/security.md). Times are UTC ISO 8601, as in 0002_players.sql.

-- Single-use group creation codes, issued by the owner (docs/operations.md). Redeeming one records
-- who used it and the group it made, so it can never make another.
CREATE TABLE creation_codes (
  code_hash TEXT PRIMARY KEY NOT NULL CHECK (length(code_hash) = 64),
  created_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT REFERENCES players (id),
  group_id TEXT,
  CHECK (
    (used_at IS NULL AND used_by IS NULL AND group_id IS NULL)
    OR (used_at IS NOT NULL AND used_by IS NOT NULL AND group_id IS NOT NULL)
  )
) STRICT;

-- The group's current join code is `join_code_hash`; rotating it replaces the hash, so every older
-- link stops working. `join_code_set_at` tells members' devices whether the code they hold is current.
CREATE TABLE groups (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 40),
  join_code_hash TEXT NOT NULL UNIQUE CHECK (length(join_code_hash) = 64),
  join_code_set_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES players (id),
  created_at TEXT NOT NULL
) STRICT;

-- A member is a row with no `removed_at`. Leaving and being removed both set it; joining again clears
-- it (removal is not a ban, FR-GR-4).
CREATE TABLE memberships (
  group_id TEXT NOT NULL REFERENCES groups (id),
  player_id TEXT NOT NULL REFERENCES players (id),
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  joined_at TEXT NOT NULL,
  removed_at TEXT,
  PRIMARY KEY (group_id, player_id)
) STRICT;

CREATE INDEX memberships_by_player ON memberships (player_id) WHERE removed_at IS NULL;
