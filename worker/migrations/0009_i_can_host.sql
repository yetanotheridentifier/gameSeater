-- I can host (FR-DP-10): the organiser of a date poll can let members offer to host a date, and a member
-- ticks I can host beside their Yes or Maybe on that date.
--
-- Two columns added in place, each with a default, so no table is made again and every row already there
-- keeps its values: a poll made before has I can host off, and an answer made before is no offer to host
-- (worker/src/migration0009.test.ts checks it). SQLite checks the new CHECKs against the rows already
-- there, which the defaults pass.

-- Whether the night, while it is finding a date, takes I can host. Off by default.
ALTER TABLE nights ADD COLUMN hosting INTEGER NOT NULL DEFAULT 0 CHECK (hosting IN (0, 1));

-- I can host on this date, which needs a Yes or Maybe, like Best for me.
ALTER TABLE date_answers ADD COLUMN can_host INTEGER NOT NULL DEFAULT 0
  CHECK (can_host IN (0, 1) AND (can_host = 0 OR answer <> 'no'));
