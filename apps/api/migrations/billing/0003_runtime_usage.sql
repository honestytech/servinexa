LOCK TABLE servinexa_billing_records IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE servinexa_billing_usage_totals (
  customer_id text NOT NULL REFERENCES customers(id),
  period_id text NOT NULL,
  period_kind text NOT NULL DEFAULT 'period' CHECK(period_kind='period'),
  quantity numeric(30,0) NOT NULL DEFAULT 0 CHECK(quantity>=0),
  managed_quantity numeric(30,0) NOT NULL DEFAULT 0 CHECK(managed_quantity>=0 AND managed_quantity<=quantity),
  positive_adjustments_minor numeric(30,0) NOT NULL DEFAULT 0 CHECK(positive_adjustments_minor>=0),
  PRIMARY KEY(customer_id,period_id),
  FOREIGN KEY(customer_id,period_kind,period_id)
    REFERENCES servinexa_billing_records(customer_id,kind,id)
);

INSERT INTO servinexa_billing_usage_totals(customer_id,period_id,quantity,managed_quantity)
SELECT customer_id,document::jsonb->'data'->>'period_id',
  sum((document::jsonb->'data'->>'quantity')::numeric),
  sum(CASE WHEN document::jsonb->'data' ? 'source' THEN
    (document::jsonb->'data'->>'quantity')::numeric ELSE 0 END)
FROM servinexa_billing_records WHERE kind='usage'
GROUP BY customer_id,document::jsonb->'data'->>'period_id';

INSERT INTO servinexa_billing_usage_totals(customer_id,period_id,positive_adjustments_minor)
SELECT a.customer_id,i.document::jsonb->'data'->'period'->>'id',
  sum((a.document::jsonb->'data'->>'amount_minor')::numeric)
FROM servinexa_billing_records a JOIN servinexa_billing_records i
  ON i.customer_id=a.customer_id AND i.kind='invoice' AND i.id=a.document::jsonb->'data'->>'invoice_id'
WHERE a.kind='adjustment' AND (a.document::jsonb->'data'->>'amount_minor')::numeric>0
GROUP BY a.customer_id,i.document::jsonb->'data'->'period'->>'id'
ON CONFLICT(customer_id,period_id) DO UPDATE SET
  positive_adjustments_minor=EXCLUDED.positive_adjustments_minor;

CREATE FUNCTION servinexa_billing_usage_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  entry jsonb := NEW.document::jsonb->'data';
  target_period text;
  units numeric := 0;
  managed numeric := 0;
  positive numeric := 0;
BEGIN
  IF NEW.kind='usage' THEN
    target_period := entry->>'period_id';
    units := (entry->>'quantity')::numeric;
    IF entry ? 'source' THEN managed := units; END IF;
  ELSIF NEW.kind='adjustment' AND (entry->>'amount_minor')::numeric>0 THEN
    SELECT document::jsonb->'data'->'period'->>'id' INTO STRICT target_period
      FROM servinexa_billing_records
      WHERE customer_id=NEW.customer_id AND kind='invoice' AND id=entry->>'invoice_id';
    positive := (entry->>'amount_minor')::numeric;
  ELSE RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.customer_id,770618));
  INSERT INTO servinexa_billing_usage_totals
    (customer_id,period_id,quantity,managed_quantity,positive_adjustments_minor)
    VALUES(NEW.customer_id,target_period,units,managed,positive)
  ON CONFLICT(customer_id,period_id) DO UPDATE SET
    quantity=servinexa_billing_usage_totals.quantity+EXCLUDED.quantity,
    managed_quantity=servinexa_billing_usage_totals.managed_quantity+EXCLUDED.managed_quantity,
    positive_adjustments_minor=servinexa_billing_usage_totals.positive_adjustments_minor+EXCLUDED.positive_adjustments_minor;
  RETURN NEW;
END;
$$;
CREATE TRIGGER servinexa_billing_usage_counter AFTER INSERT ON servinexa_billing_records
  FOR EACH ROW EXECUTE FUNCTION servinexa_billing_usage_total();
