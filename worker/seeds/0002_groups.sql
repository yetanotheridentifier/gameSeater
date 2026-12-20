-- Two local dev groups of the seed players (0001_players.sql), and one unused creation code. Loaded by
-- `npm run seed` into the LOCAL database only; idempotent, so seeding twice is safe.
--
-- Codes, all public test values that exist only in local databases:
--
--   Thursday Games      00000000-0000-4000-8000-000000000101  join code seedthursdaygame
--   Sunday Boardgamers  00000000-0000-4000-8000-000000000102  join code seedsundaygames2
--   creation code       seedcreationcode (unused; seeding again makes it unused again)
--
-- So the local invite links are
--   http://localhost:5173/join#g=00000000-0000-4000-8000-000000000101&c=seedthursdaygame
--   http://localhost:5173/join#g=00000000-0000-4000-8000-000000000102&c=seedsundaygames2
INSERT INTO groups (id, name, join_code_hash, join_code_set_at, created_by, created_at) VALUES
  ('00000000-0000-4000-8000-000000000101', 'Thursday Games', 'f91d6afa8ea9ce3c9c6d79104c7f849139cb3b515cf10387e12c3486c7e04a0c', '2026-12-01T00:00:00.000Z', '00000000-0000-4000-8000-000000000001', '2026-12-01T00:00:00.000Z'),
  ('00000000-0000-4000-8000-000000000102', 'Sunday Boardgamers', '752926db47f168ef45f3f8bad903b80ea1ce3d31ee49fd6df6904d3b115a53b7', '2026-12-01T00:00:00.000Z', '00000000-0000-4000-8000-000000000010', '2026-12-01T00:00:00.000Z')
ON CONFLICT (id) DO UPDATE SET
  name = excluded.name,
  join_code_hash = excluded.join_code_hash,
  join_code_set_at = excluded.join_code_set_at;

-- Thursday Games: the nine members the screen designs show, with Jim B and Priya R as admins.
-- Sunday Boardgamers: Hana J (admin), Jim B, Dan W, Ellie M, Ivy N and Kit D.
INSERT INTO memberships (group_id, player_id, role, joined_at) VALUES
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'admin', '2026-12-01T00:00:01.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000002', 'member', '2026-12-01T00:00:02.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000007', 'member', '2026-12-01T00:00:03.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000004', 'admin', '2026-12-01T00:00:04.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000006', 'member', '2026-12-01T00:00:05.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000003', 'member', '2026-12-01T00:00:06.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000005', 'member', '2026-12-01T00:00:07.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000008', 'member', '2026-12-01T00:00:08.000Z'),
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000009', 'member', '2026-12-01T00:00:09.000Z'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000010', 'admin', '2026-12-01T00:00:01.000Z'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000001', 'member', '2026-12-01T00:00:02.000Z'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000003', 'member', '2026-12-01T00:00:03.000Z'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000005', 'member', '2026-12-01T00:00:04.000Z'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000011', 'member', '2026-12-01T00:00:05.000Z'),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000012', 'member', '2026-12-01T00:00:06.000Z')
ON CONFLICT (group_id, player_id) DO UPDATE SET
  role = excluded.role,
  joined_at = excluded.joined_at,
  removed_at = NULL;

INSERT OR REPLACE INTO creation_codes (code_hash, created_at) VALUES
  ('da44481ad3320bf5e01467c46116f708cb9be6ea42b499ca81fb7064f3cda50e', '2026-12-01T00:00:00.000Z');
