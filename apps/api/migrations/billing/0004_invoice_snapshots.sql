LOCK TABLE servinexa_billing_records IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE servinexa_billing_records
  DROP CONSTRAINT servinexa_billing_records_kind_check;
ALTER TABLE servinexa_billing_records
  ADD CONSTRAINT servinexa_billing_records_kind_check CHECK (
    kind IN ('plan','period','entitlement','usage','invoice','adjustment','invoice_identity','invoice_basis','invoice_snapshot')
  );
