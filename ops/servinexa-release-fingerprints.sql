\set ON_ERROR_STOP on
SET default_transaction_read_only = on;
SET statement_timeout = '15s';
SELECT format(
  $query$SELECT json_build_object(
    'relation', %L, 'rows', count(*),
    'fingerprint', md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' ORDER BY to_jsonb(t)::text), ''))
  ) FROM %I.%I t$query$,
  schemaname || '.' || tablename, schemaname, tablename
)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
\gexec
SELECT format(
  $query$SELECT json_build_object(
    'sequence', %L, 'last_value', last_value, 'is_called', is_called
  ) FROM %I.%I$query$,
  n.nspname || '.' || c.relname, n.nspname, c.relname
)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'S' ORDER BY c.relname
\gexec
