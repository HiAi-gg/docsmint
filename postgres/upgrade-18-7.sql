-- Run manually as the extension owner with clients stopped and a verified backup.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $check$
BEGIN
  IF current_setting('server_version_num')::integer <> 180007 THEN
    RAISE EXCEPTION 'This maintenance procedure requires PostgreSQL 18.7';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM (VALUES ('vector', '1.0.0'), ('vectorscale', '0.9.1'), ('age', '1.8.0')) AS required(ext, target)
    LEFT JOIN pg_available_extensions a ON a.name = required.ext
    WHERE a.installed_version IS NULL OR a.default_version IS DISTINCT FROM required.target
  ) THEN
    RAISE EXCEPTION 'Check installed extensions and the target image before updating';
  END IF;
END
$check$;

ALTER EXTENSION vector UPDATE TO '1.0.0';
ALTER EXTENSION vectorscale UPDATE TO '0.9.1';
ALTER EXTENSION age UPDATE TO '1.8.0';

SELECT extname, extversion FROM pg_extension
WHERE extname IN ('vector', 'vectorscale', 'age') ORDER BY extname;
COMMIT;
