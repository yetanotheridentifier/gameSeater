-- Players (FR-ID-1 to 4). The client makes the ID (a UUIDv4) and a 128-bit device secret; the server
-- keeps only the secret's SHA-256 (docs/security.md). Deleting a player is a soft delete that erases
-- the name and the hash, so the row only keeps plans readable ("Former player") and the ID cannot be
-- registered again. Times are UTC, ISO 8601 with milliseconds, as `Date.prototype.toISOString` writes.
CREATE TABLE players (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  display_name TEXT CHECK (length(display_name) BETWEEN 2 AND 24),
  secret_hash TEXT CHECK (length(secret_hash) = 64),
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  -- A live player has a name and a hash; a deleted one has neither.
  CHECK (
    (deleted_at IS NULL AND display_name IS NOT NULL AND secret_hash IS NOT NULL)
    OR (deleted_at IS NOT NULL AND display_name IS NULL AND secret_hash IS NULL)
  )
) STRICT;
