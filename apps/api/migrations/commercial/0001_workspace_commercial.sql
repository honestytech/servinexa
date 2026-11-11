CREATE TABLE servinexa_commercial_heads (
  customer_id text PRIMARY KEY REFERENCES customers(id),
  document text NOT NULL
);

CREATE TABLE servinexa_commercial_records (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers(id),
  kind text NOT NULL CHECK (kind IN ('profile','offer','acceptance','activation','completion','audit')),
  id text NOT NULL,
  document text NOT NULL,
  UNIQUE (customer_id,kind,id)
);
CREATE INDEX servinexa_commercial_records_page
  ON servinexa_commercial_records(customer_id,kind,sequence DESC);

CREATE FUNCTION servinexa_commercial_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Commercial history is immutable';
END;
$$;
CREATE TRIGGER servinexa_commercial_records_immutable
  BEFORE UPDATE OR DELETE ON servinexa_commercial_records
  FOR EACH ROW EXECUTE FUNCTION servinexa_commercial_immutable();
