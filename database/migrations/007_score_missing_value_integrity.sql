-- Preserve absent assessment components as NULL for newly inserted score records.
-- Existing values are intentionally not rewritten because a historical zero may
-- be a genuine score and cannot safely be distinguished from a former default.
ALTER TABLE scores
  ALTER COLUMN test1 DROP DEFAULT,
  ALTER COLUMN test2 DROP DEFAULT,
  ALTER COLUMN test3 DROP DEFAULT,
  ALTER COLUMN examination DROP DEFAULT;

-- Result subject rows are derived output; do not synthesize missing marks as zero.
ALTER TABLE result_subjects
  ALTER COLUMN test1 DROP DEFAULT,
  ALTER COLUMN test2 DROP DEFAULT,
  ALTER COLUMN test3 DROP DEFAULT,
  ALTER COLUMN examination DROP DEFAULT,
  ALTER COLUMN total DROP DEFAULT,
  ALTER COLUMN percentage DROP DEFAULT;

-- Retain calculation precision for averages and cumulative averages.
ALTER TABLE results
  ALTER COLUMN term_average TYPE NUMERIC(10,4) USING term_average::NUMERIC(10,4),
  ALTER COLUMN cumulative_average TYPE NUMERIC(10,4) USING cumulative_average::NUMERIC(10,4);
