LOCK TABLE servinexa_billing_records IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE servinexa_billing_records DROP CONSTRAINT servinexa_billing_records_kind_check;
ALTER TABLE servinexa_billing_records ADD CONSTRAINT servinexa_billing_records_kind_check CHECK (
  kind IN ('plan','period','entitlement','usage','invoice','adjustment','invoice_identity','invoice_basis','invoice_snapshot',
    'invoice_issue','payment','payment_allocation','allocation_reversal','credit_note','payment_refund','billing_reconciliation')
);
CREATE UNIQUE INDEX servinexa_billing_legal_number ON servinexa_billing_records
  ((document::jsonb->'data'->>'issuer_ref'),(document::jsonb->'data'->>'legal_number'))
  WHERE kind IN ('invoice_issue','credit_note');
CREATE UNIQUE INDEX servinexa_billing_issued_source ON servinexa_billing_records
  (customer_id,(document::jsonb->'data'->>'invoice_id')) WHERE kind='invoice_issue';
CREATE UNIQUE INDEX servinexa_billing_payment_reference ON servinexa_billing_records
  ((document::jsonb->'data'->>'account_ref'),(document::jsonb->'data'->>'reference')) WHERE kind IN ('payment','payment_refund');
CREATE UNIQUE INDEX servinexa_billing_allocation_reversal ON servinexa_billing_records
  (customer_id,(document::jsonb->'data'->>'allocation_id')) WHERE kind='allocation_reversal';
CREATE INDEX servinexa_billing_issue_entries ON servinexa_billing_records
  (customer_id,kind,(document::jsonb->'data'->>'issue_id'));
CREATE INDEX servinexa_billing_payment_entries ON servinexa_billing_records
  (customer_id,kind,(document::jsonb->'data'->>'payment_id')) WHERE kind IN ('payment_allocation','payment_refund');

CREATE TABLE servinexa_operator_billing_records (
  sequence bigserial UNIQUE NOT NULL,
  operator_id text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('tariff','period','usage','cost_snapshot','statement','reconciliation','payment')),
  id text NOT NULL,
  document text NOT NULL CHECK (
    document::jsonb->>'operator_id'=operator_id AND
    document::jsonb->>'kind'=kind AND document::jsonb->>'id'=id
  ),
  PRIMARY KEY(operator_id,kind,id)
);
CREATE INDEX servinexa_operator_billing_history ON servinexa_operator_billing_records(operator_id,kind,sequence DESC);
CREATE INDEX servinexa_operator_billing_period_entries ON servinexa_operator_billing_records
  (operator_id,kind,(document::jsonb->'data'->>'period_id'));
CREATE UNIQUE INDEX servinexa_operator_receipt_reference ON servinexa_operator_billing_records
  (operator_id,(document::jsonb->'data'->>'receipt_ref')) WHERE kind='usage';
CREATE UNIQUE INDEX servinexa_operator_customer_usage ON servinexa_operator_billing_records
  (operator_id,(document::jsonb->'data'->>'tenant_id'),(document::jsonb->'data'->>'customer_usage_id'))
  WHERE kind='usage' AND document::jsonb->'data' ? 'customer_usage_id';
CREATE UNIQUE INDEX servinexa_operator_cost_snapshot_period ON servinexa_operator_billing_records
  (operator_id,(document::jsonb->'data'->'period'->>'id')) WHERE kind='cost_snapshot';
CREATE UNIQUE INDEX servinexa_operator_statement_reference ON servinexa_operator_billing_records
  (operator_id,(document::jsonb->'data'->>'reference')) WHERE kind='statement';
CREATE UNIQUE INDEX servinexa_operator_payment_reference ON servinexa_operator_billing_records
  ((document::jsonb->'data'->>'account_ref'),(document::jsonb->'data'->>'reference')) WHERE kind='payment';
CREATE INDEX servinexa_operator_statement_entries ON servinexa_operator_billing_records
  (operator_id,kind,(document::jsonb->'data'->>'statement_id'));
CREATE TRIGGER servinexa_operator_billing_immutable BEFORE UPDATE OR DELETE ON servinexa_operator_billing_records
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
