-- Date polls (FR-DP-1 to 9): a night can be made before its date is known. Its status is then
-- `finding_date`, it has no start time and maybe no place, and the group answers a short list of date
-- options until the organiser picks one.
--
-- SQLite cannot change a CHECK or a NOT NULL in place, so `nights` is made again, and with it every
-- table that refers to it. Dropping `nights` alone would not do: with foreign keys on, as D1 always
-- has them, DROP TABLE deletes the rows first, and ON DELETE CASCADE would take every game, response,
-- ranking and plan with them (worker/src/migration0008.test.ts shows it). So each table is made anew
-- as `<name>_new`, filled from the old, the old ones are dropped children first, so no drop has rows
-- left to cascade to, and the new ones are renamed into place, which rewrites their references.
--
-- Apart from `nights`, only `responses` changes: `attendance` may be NULL, for a player who has ranked
-- games but not said whether they are coming. That is everyone while the date is open, and whoever had
-- not answered the chosen date once it is picked.

CREATE TABLE nights_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  group_id TEXT NOT NULL REFERENCES groups (id),
  organiser_id TEXT NOT NULL REFERENCES players (id),
  -- NULL while the night is finding a date, and after it is cancelled without one.
  starts_at_utc TEXT CHECK (starts_at_utc GLOB '????-??-??T??:??:??.???Z'),
  tz TEXT NOT NULL CHECK (length(tz) BETWEEN 1 AND 64),
  -- Optional until the date is picked.
  location TEXT CHECK (length(location) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('finding_date', 'open', 'locked', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (status <> 'finding_date' OR starts_at_utc IS NULL),
  CHECK (starts_at_utc IS NOT NULL OR status IN ('finding_date', 'cancelled')),
  CHECK (location IS NOT NULL OR starts_at_utc IS NULL)
) STRICT;

CREATE TABLE suggestions_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  night_id TEXT NOT NULL REFERENCES nights_new (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  name_key TEXT NOT NULL CHECK (length(name_key) > 0),
  preferred_players INTEGER NOT NULL CHECK (preferred_players BETWEEN 2 AND 30),
  min_players INTEGER CHECK (min_players BETWEEN 2 AND preferred_players),
  max_players INTEGER CHECK (max_players BETWEEN preferred_players AND 30),
  suggested_by TEXT NOT NULL REFERENCES players (id),
  created_at TEXT NOT NULL,
  withdrawn_at TEXT
) STRICT;

CREATE TABLE responses_new (
  night_id TEXT NOT NULL REFERENCES nights_new (id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players (id),
  -- NULL: ranked, but not yet said whether coming.
  attendance TEXT CHECK (attendance IN ('yes', 'maybe', 'no')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (night_id, player_id)
) STRICT;

CREATE TABLE preferences_new (
  night_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  suggestion_id TEXT NOT NULL REFERENCES suggestions_new (id) ON DELETE CASCADE,
  rank INTEGER NOT NULL CHECK (rank BETWEEN 1 AND 30),
  can_teach INTEGER NOT NULL CHECK (can_teach IN (0, 1)),
  PRIMARY KEY (night_id, player_id, suggestion_id),
  FOREIGN KEY (night_id, player_id) REFERENCES responses_new (night_id, player_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE plans_new (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE CHECK (length(id) = 36),
  night_id TEXT NOT NULL REFERENCES nights_new (id) ON DELETE CASCADE,
  created_by TEXT NOT NULL REFERENCES players (id),
  plan_json TEXT NOT NULL CHECK (json_valid(plan_json)),
  score_json TEXT NOT NULL CHECK (json_valid(score_json)),
  published INTEGER NOT NULL CHECK (published IN (0, 1)),
  created_at TEXT NOT NULL,
  retired_at TEXT
) STRICT;

-- Parents before children, so every reference holds as each row arrives.
INSERT INTO nights_new (id, group_id, organiser_id, starts_at_utc, tz, location, status, created_at, updated_at)
  SELECT id, group_id, organiser_id, starts_at_utc, tz, location, status, created_at, updated_at FROM nights;
INSERT INTO suggestions_new (id, night_id, name, name_key, preferred_players, min_players, max_players, suggested_by,
    created_at, withdrawn_at)
  SELECT id, night_id, name, name_key, preferred_players, min_players, max_players, suggested_by, created_at,
    withdrawn_at FROM suggestions;
INSERT INTO responses_new (night_id, player_id, attendance, updated_at)
  SELECT night_id, player_id, attendance, updated_at FROM responses;
INSERT INTO preferences_new (night_id, player_id, suggestion_id, rank, can_teach)
  SELECT night_id, player_id, suggestion_id, rank, can_teach FROM preferences;
INSERT INTO plans_new (seq, id, night_id, created_by, plan_json, score_json, published, created_at, retired_at)
  SELECT seq, id, night_id, created_by, plan_json, score_json, published, created_at, retired_at FROM plans;

-- Children before parents: by the time a table is dropped, nothing that refers to it has rows.
DROP TABLE preferences;
DROP TABLE plans;
DROP TABLE responses;
DROP TABLE suggestions;
DROP TABLE nights;

ALTER TABLE nights_new RENAME TO nights;
ALTER TABLE suggestions_new RENAME TO suggestions;
ALTER TABLE responses_new RENAME TO responses;
ALTER TABLE preferences_new RENAME TO preferences;
ALTER TABLE plans_new RENAME TO plans;

-- The indexes went with the old tables; these are the same ones (0004 to 0007 say what each is for).
CREATE INDEX nights_by_group ON nights (group_id, starts_at_utc);
CREATE UNIQUE INDEX suggestions_by_name ON suggestions (night_id, name_key) WHERE withdrawn_at IS NULL;
CREATE INDEX suggestions_by_night ON suggestions (night_id, created_at, id);
CREATE INDEX responses_by_player ON responses (player_id);
CREATE INDEX preferences_by_suggestion ON preferences (suggestion_id);
CREATE INDEX plans_by_night ON plans (night_id, seq);

-- The date options of a night finding a date (FR-DP-1, FR-DP-5): 2 to 8, which the Worker holds, each a
-- start time no other option of the night has. An option is never changed, only removed, and they all
-- go when the date is picked. A night cancelled without a date keeps them: they say when it is purged.
CREATE TABLE date_options (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  night_id TEXT NOT NULL REFERENCES nights (id) ON DELETE CASCADE,
  starts_at_utc TEXT NOT NULL CHECK (starts_at_utc GLOB '????-??-??T??:??:??.???Z'),
  created_at TEXT NOT NULL,
  UNIQUE (night_id, starts_at_utc),
  -- For date_answers to refer to an option and its night together.
  UNIQUE (id, night_id)
) STRICT;

-- One member's answer to one option (FR-DP-2), going with its option. `night_id` is the option's own,
-- which the reference holds, so that at most one answer of a member per night is Best for me.
CREATE TABLE date_answers (
  option_id TEXT NOT NULL,
  night_id TEXT NOT NULL,
  player_id TEXT NOT NULL REFERENCES players (id),
  answer TEXT NOT NULL CHECK (answer IN ('yes', 'maybe', 'no')),
  -- Best for me, which needs a Yes or Maybe.
  best INTEGER NOT NULL DEFAULT 0 CHECK (best IN (0, 1) AND (best = 0 OR answer <> 'no')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (option_id, player_id),
  FOREIGN KEY (option_id, night_id) REFERENCES date_options (id, night_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX date_answers_best ON date_answers (night_id, player_id) WHERE best = 1;
-- For a night's answers, and for deleting a player's without a full scan.
CREATE INDEX date_answers_by_night ON date_answers (night_id, player_id);
CREATE INDEX date_answers_by_player ON date_answers (player_id);
