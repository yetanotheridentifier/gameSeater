-- Baseline: creates no tables. It exists so the migration pipeline (tests, CI and both deployed
-- databases) runs end to end before the data model does: applying it records 0001_baseline.sql in
-- d1_migrations. The data model's tables arrive in later migrations, one per feature that needs them.
SELECT 1;
