CREATE TABLE servinexa_meta_stock_metadata (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_stock_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_stock_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_meta_stock_heads (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  catalog_id text NOT NULL,
  product_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  payload text NOT NULL CHECK (octet_length(payload) <= 32768),
  PRIMARY KEY (tenant_id,application_id,connection_id,catalog_id,product_id)
);
CREATE TABLE servinexa_meta_stock_operations (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  catalog_id text NOT NULL,
  product_id text NOT NULL,
  operation_id text NOT NULL CHECK (operation_id ~ '^[a-f0-9]{32}$'),
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  request_payload text NOT NULL CHECK (octet_length(request_payload) <= 32768),
  state text NOT NULL CHECK (state IN ('unknown','accepted','not_sent')),
  actor_id text NOT NULL,
  created_at double precision NOT NULL CHECK (created_at >= 0 AND created_at < 'Infinity'::double precision),
  PRIMARY KEY (tenant_id,application_id,connection_id,operation_id),
  FOREIGN KEY (tenant_id,application_id,connection_id,catalog_id,product_id)
    REFERENCES servinexa_meta_stock_heads(tenant_id,application_id,connection_id,catalog_id,product_id)
);
CREATE INDEX servinexa_meta_stock_operation_rate ON servinexa_meta_stock_operations
  (tenant_id,application_id,connection_id,created_at DESC);
CREATE FUNCTION servinexa_meta_stock_operation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.connection_id IS DISTINCT FROM OLD.connection_id OR NEW.catalog_id IS DISTINCT FROM OLD.catalog_id
    OR NEW.product_id IS DISTINCT FROM OLD.product_id OR NEW.operation_id IS DISTINCT FROM OLD.operation_id
    OR NEW.request_digest IS DISTINCT FROM OLD.request_digest OR NEW.request_payload IS DISTINCT FROM OLD.request_payload
    OR NEW.actor_id IS DISTINCT FROM OLD.actor_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR OLD.state <> 'unknown' THEN
    RAISE EXCEPTION 'Meta stock operation is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER servinexa_meta_stock_operation_immutable BEFORE UPDATE
  ON servinexa_meta_stock_operations FOR EACH ROW EXECUTE FUNCTION servinexa_meta_stock_operation_guard();
CREATE TRIGGER servinexa_meta_stock_operation_no_delete BEFORE DELETE
  ON servinexa_meta_stock_operations FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_meta_seller_stock_checks (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  connection_id text NOT NULL,
  reference text NOT NULL,
  check_id text NOT NULL CHECK (check_id ~ '^[a-f0-9]{32}$'),
  actor_id text NOT NULL,
  checked_at double precision NOT NULL CHECK (checked_at >= 0 AND checked_at < 'Infinity'::double precision),
  PRIMARY KEY (tenant_id,application_id,connection_id,check_id),
  FOREIGN KEY (tenant_id,application_id,connection_id,reference)
    REFERENCES servinexa_meta_commerce_requests(tenant_id,application_id,connection_id,reference)
);
CREATE INDEX servinexa_meta_seller_stock_checks_request ON servinexa_meta_seller_stock_checks
  (tenant_id,application_id,connection_id,reference,checked_at DESC,check_id DESC);
CREATE TRIGGER servinexa_meta_seller_stock_checks_immutable BEFORE UPDATE OR DELETE
  ON servinexa_meta_seller_stock_checks FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
