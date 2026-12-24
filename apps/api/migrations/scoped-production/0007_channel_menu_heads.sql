CREATE INDEX connect_binding_account_lookup ON connect_bindings((document::jsonb->>'account_id'))
  WHERE document::jsonb->>'account_id' IS NOT NULL;
CREATE INDEX servinexa_scoped_channel_restrictions ON servinexa_production_scoped_grants(tenant_id,application_id,binding_id)
  WHERE state='revoked' OR document->>'operator_revoked'='true';

CREATE TABLE servinexa_ussd_menu_heads (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  service_key text NOT NULL,
  binding_id text NOT NULL,
  publication_id text NOT NULL,
  channel_revision integer NOT NULL CHECK(channel_revision>0),
  PRIMARY KEY(tenant_id,application_id,service_key),
  FOREIGN KEY(tenant_id,application_id,binding_id,publication_id)
    REFERENCES servinexa_production_scoped_grants(tenant_id,application_id,binding_id,publication_id)
);
INSERT INTO servinexa_ussd_menu_heads
  SELECT DISTINCT ON(g.tenant_id,g.application_id,b.service_key)
    g.tenant_id,g.application_id,b.service_key,g.binding_id,g.publication_id,
    (g.document->>'channel_revision')::integer
  FROM servinexa_production_scoped_grants g JOIN connect_bindings b
    ON b.tenant_id=g.tenant_id AND b.application_id=g.application_id AND b.id=g.binding_id
  WHERE b.document::jsonb->>'channel'='ussd' AND b.service_key IS NOT NULL
    AND g.document->>'channel_revision' ~ '^[1-9][0-9]*$'
  ORDER BY g.tenant_id,g.application_id,b.service_key,
    (g.document->>'channel_revision')::integer DESC,g.publication_id DESC;

CREATE TABLE servinexa_channel_menu_head_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_channel_menu_head_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_channel_menu_head_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
