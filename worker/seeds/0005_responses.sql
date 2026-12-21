-- A response to the seed night (0003_nights.sql) from every member of Thursday Games, ranking the seed
-- games (0004_suggestions.sql): six Yes, two Maybe and one No, as the night design shows. Loaded by
-- `npm run seed` into the LOCAL database only.
--
-- Idempotent: it first clears every response to the seed night, and their rankings with them, so ranks
-- always run from 1 with no gaps whatever a developer changed. A file of its own, because loading the
-- games again deletes the rankings that refer to them.
DELETE FROM responses WHERE night_id = '00000000-0000-4000-8000-000000000201';

INSERT INTO responses (night_id, player_id, attendance, updated_at) VALUES
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000001', 'yes', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000002', 'yes', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000003', 'yes', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000004', 'yes', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000005', 'maybe', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000006', 'yes', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000007', 'yes', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000008', 'maybe', '2026-12-02T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000009', 'no', '2026-12-02T00:00:00.000Z');

-- Player (last two digits), game (last three) and rank; can_teach is 1 for the games they can teach.
INSERT INTO preferences (night_id, player_id, suggestion_id, rank, can_teach)
SELECT
  '00000000-0000-4000-8000-000000000201',
  '00000000-0000-4000-8000-0000000000' || column1,
  '00000000-0000-4000-8000-000000000' || column2,
  column3,
  column4
FROM (VALUES
  ('01', '301', 1, 1), -- Jim B: Brass, Cascadia, Ark Nova
  ('01', '302', 2, 1),
  ('01', '303', 3, 1),
  ('02', '301', 1, 0), -- Sam K: Brass, Cascadia, Heat
  ('02', '302', 2, 1),
  ('02', '304', 3, 0),
  ('03', '303', 1, 0), -- Dan W: Ark Nova, Brass
  ('03', '301', 2, 0),
  ('04', '303', 1, 0), -- Priya R: Ark Nova, Brass, Wingspan
  ('04', '301', 2, 1),
  ('04', '305', 3, 1),
  ('05', '305', 1, 1), -- Ellie M: Wingspan, Cascadia
  ('05', '302', 2, 1),
  ('06', '302', 1, 0), -- Chris T: Cascadia, Codenames, Heat
  ('06', '306', 2, 1),
  ('06', '304', 3, 0),
  ('07', '304', 1, 0), -- Alex P: Heat, Brass
  ('07', '301', 2, 0),
  ('08', '306', 1, 1) -- Fran O: Codenames
);
