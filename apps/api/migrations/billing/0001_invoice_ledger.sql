CREATE TABLE servinexa_billing_records (
  sequence bigserial UNIQUE NOT NULL,
  customer_id text NOT NULL REFERENCES customers(id),
  kind text NOT NULL CHECK(kind IN ('plan','period','entitlement','usage','invoice','adjustment')),
  id text NOT NULL,
  document text NOT NULL CHECK (
    document::jsonb->>'tenant_id'=customer_id AND
    document::jsonb->>'kind'=kind AND document::jsonb->>'id'=id
  ),
  PRIMARY KEY(customer_id,kind,id)
);
CREATE INDEX servinexa_billing_history ON servinexa_billing_records(customer_id,kind,sequence DESC);
CREATE TABLE servinexa_billing_charges (
  customer_id text NOT NULL REFERENCES customers(id),
  source text NOT NULL,
  invoice_kind text NOT NULL DEFAULT 'invoice' CHECK(invoice_kind='invoice'),
  invoice_id text NOT NULL,
  PRIMARY KEY(customer_id,source),
  FOREIGN KEY(customer_id,invoice_kind,invoice_id)
    REFERENCES servinexa_billing_records(customer_id,kind,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TRIGGER servinexa_billing_records_immutable BEFORE UPDATE OR DELETE ON servinexa_billing_records
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_billing_charges_immutable BEFORE UPDATE OR DELETE ON servinexa_billing_charges
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
