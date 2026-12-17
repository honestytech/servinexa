CREATE TABLE servinexa_commerce_checkout_metadata (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_commerce_checkout_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_commerce_checkout_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_commerce_checkouts (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  reference text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  gateway_digest text NOT NULL CHECK (gateway_digest ~ '^[a-f0-9]{64}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 32768),
  operation_count integer NOT NULL CHECK (operation_count BETWEEN 1 AND 128),
  operation_window double precision NOT NULL CHECK (operation_window >= 0 AND operation_window < 'Infinity'::double precision),
  PRIMARY KEY (tenant_id,application_id,connection_id,reference),
  FOREIGN KEY (tenant_id,application_id,connection_id,reference)
    REFERENCES servinexa_meta_commerce_requests(tenant_id,application_id,connection_id,reference)
);
CREATE TABLE servinexa_commerce_operations (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  operation_id text NOT NULL CHECK (operation_id ~ '^[a-f0-9]{32}$'),
  reference text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  request_payload text NOT NULL CHECK (octet_length(request_payload) <= 65536),
  state text NOT NULL CHECK (state IN ('unknown','succeeded','rejected')),
  result_digest text CHECK (result_digest ~ '^[a-f0-9]{64}$'),
  actor_id text NOT NULL,
  created_at double precision NOT NULL CHECK (created_at >= 0 AND created_at < 'Infinity'::double precision),
  PRIMARY KEY (tenant_id,application_id,connection_id,operation_id),
  FOREIGN KEY (tenant_id,application_id,connection_id,reference)
    REFERENCES servinexa_commerce_checkouts(tenant_id,application_id,connection_id,reference)
);
CREATE INDEX servinexa_commerce_operations_request ON servinexa_commerce_operations
  (tenant_id,application_id,connection_id,reference,created_at DESC,operation_id DESC);
CREATE FUNCTION servinexa_commerce_operation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.connection_id IS DISTINCT FROM OLD.connection_id OR NEW.operation_id IS DISTINCT FROM OLD.operation_id
    OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.request_digest IS DISTINCT FROM OLD.request_digest
    OR NEW.request_payload IS DISTINCT FROM OLD.request_payload OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at OR OLD.state <> 'unknown' THEN
    RAISE EXCEPTION 'commerce operation is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER servinexa_commerce_operation_immutable BEFORE UPDATE
  ON servinexa_commerce_operations FOR EACH ROW EXECUTE FUNCTION servinexa_commerce_operation_guard();
CREATE TRIGGER servinexa_commerce_operation_no_delete BEFORE DELETE
  ON servinexa_commerce_operations FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
