CREATE INDEX servinexa_billing_invoice_period
  ON servinexa_billing_records(customer_id,(document::jsonb->'data'->'period'->>'id'),id)
  WHERE kind='invoice';
CREATE INDEX servinexa_billing_adjustment_invoice
  ON servinexa_billing_records(customer_id,(document::jsonb->'data'->>'invoice_id'))
  WHERE kind='adjustment';
