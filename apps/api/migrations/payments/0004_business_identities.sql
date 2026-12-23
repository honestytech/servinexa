CREATE TABLE servinexa_payment_identity_metadata (
  singleton boolean PRIMARY KEY CHECK (singleton),
  digest varchar(64) NOT NULL
);
CREATE TABLE servinexa_payment_business_identities (
  tenant_id varchar(64) NOT NULL,
  application_id varchar(32) NOT NULL,
  identity_hash varchar(64) NOT NULL,
  payment_id varchar(32) NOT NULL,
  PRIMARY KEY (tenant_id,application_id,identity_hash),
  UNIQUE (tenant_id,application_id,payment_id),
  FOREIGN KEY (tenant_id,application_id,payment_id)
    REFERENCES servinexa_payments(tenant_id,application_id,id)
);
