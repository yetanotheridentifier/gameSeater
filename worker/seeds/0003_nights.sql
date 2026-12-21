-- One upcoming night of Thursday Games (0002_groups.sql), organised by Jim B. Loaded by `npm run seed`
-- into the LOCAL database only; idempotent, so seeding twice is safe.
--
-- It is always on the next Thursday from tomorrow at 19:00 UTC, worked out when the seed runs, so it is
-- upcoming whenever that is. Seeding again moves it forward, and reopens it if it was locked or
-- cancelled.
--
--   night  00000000-0000-4000-8000-000000000201
--   link   http://localhost:5173/n/00000000-0000-4000-8000-000000000201
INSERT INTO nights (id, group_id, organiser_id, starts_at_utc, tz, location, status, created_at, updated_at) VALUES
  (
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000001',
    strftime('%Y-%m-%dT19:00:00.000Z', 'now', '+1 day', 'weekday 4'),
    'Europe/London',
    'The Dice Box',
    'open',
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z'
  )
ON CONFLICT (id) DO UPDATE SET
  group_id = excluded.group_id,
  organiser_id = excluded.organiser_id,
  starts_at_utc = excluded.starts_at_utc,
  tz = excluded.tz,
  location = excluded.location,
  status = excluded.status;

-- An open night has no plan.
DELETE FROM plans WHERE night_id = '00000000-0000-4000-8000-000000000201';
