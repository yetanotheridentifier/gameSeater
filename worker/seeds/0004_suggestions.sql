-- Six games suggested for the seed night (0003_nights.sql) by members of Thursday Games: the ones the
-- night design shows, with its player ranges. Loaded by `npm run seed` into the LOCAL database only.
--
-- Idempotent: OR REPLACE restores a game that was edited or withdrawn, and takes the place of one a
-- developer added under the same name. A NULL min or max follows Best (preferred_players), as in the app.
INSERT OR REPLACE INTO suggestions
  (id, night_id, name, name_key, preferred_players, min_players, max_players, suggested_by, created_at) VALUES
  ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'Brass: Birmingham', 'brassbirmingham', 4, NULL, 4, '00000000-0000-4000-8000-000000000001', '2026-12-01T00:00:01.000Z'),
  ('00000000-0000-4000-8000-000000000302', '00000000-0000-4000-8000-000000000201', 'Cascadia', 'cascadia', 3, NULL, NULL, '00000000-0000-4000-8000-000000000002', '2026-12-01T00:00:02.000Z'),
  ('00000000-0000-4000-8000-000000000303', '00000000-0000-4000-8000-000000000201', 'Ark Nova', 'arknova', 3, 3, NULL, '00000000-0000-4000-8000-000000000004', '2026-12-01T00:00:03.000Z'),
  ('00000000-0000-4000-8000-000000000304', '00000000-0000-4000-8000-000000000201', 'Heat', 'heat', 5, NULL, NULL, '00000000-0000-4000-8000-000000000007', '2026-12-01T00:00:04.000Z'),
  ('00000000-0000-4000-8000-000000000305', '00000000-0000-4000-8000-000000000201', 'Wingspan', 'wingspan', 4, NULL, NULL, '00000000-0000-4000-8000-000000000005', '2026-12-01T00:00:05.000Z'),
  ('00000000-0000-4000-8000-000000000306', '00000000-0000-4000-8000-000000000201', 'Codenames', 'codenames', 6, 4, 8, '00000000-0000-4000-8000-000000000001', '2026-12-01T00:00:06.000Z');
