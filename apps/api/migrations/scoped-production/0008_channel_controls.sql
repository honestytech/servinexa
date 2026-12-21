CREATE INDEX connect_ussd_live_binding_started ON connect_ussd_sessions
  (binding_id,((document::jsonb->>'started_at')::double precision))
  WHERE document::jsonb->>'ended'='false';

CREATE TABLE servinexa_channel_controls (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  channel text NOT NULL CHECK(channel IN ('whatsapp','ussd')),
  asset text NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  restricted boolean NOT NULL,
  decision_id text REFERENCES servinexa_production_activation_decisions(id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(tenant_id,application_id,channel,asset)
);
CREATE TABLE servinexa_channel_control_events (
  tenant_id text NOT NULL,
  application_id text NOT NULL,
  channel text NOT NULL,
  asset text NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  restricted boolean NOT NULL,
  decision_id text REFERENCES servinexa_production_activation_decisions(id) DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(tenant_id,application_id,channel,asset,revision)
);
CREATE TRIGGER servinexa_channel_control_events_immutable BEFORE UPDATE OR DELETE
  ON servinexa_channel_control_events FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
ALTER TABLE servinexa_channel_controls ADD FOREIGN KEY
  (tenant_id,application_id,channel,asset,revision)
  REFERENCES servinexa_channel_control_events(tenant_id,application_id,channel,asset,revision)
  DEFERRABLE INITIALLY DEFERRED;
INSERT INTO servinexa_channel_controls
  SELECT DISTINCT g.tenant_id,g.application_id,b.document::jsonb->>'channel',
    CASE WHEN b.document::jsonb->>'channel'='ussd' THEN b.service_key
      ELSE b.document::jsonb->>'account_id' END,1,true,NULL
  FROM servinexa_production_scoped_grants g JOIN connect_bindings b
    ON b.tenant_id=g.tenant_id AND b.application_id=g.application_id AND b.id=g.binding_id
  WHERE (g.state='revoked' OR g.document->>'operator_revoked'='true')
    AND b.document::jsonb->>'channel' IN ('whatsapp','ussd')
    AND CASE WHEN b.document::jsonb->>'channel'='ussd' THEN b.service_key
      ELSE b.document::jsonb->>'account_id' END IS NOT NULL;
INSERT INTO servinexa_channel_control_events SELECT * FROM servinexa_channel_controls;

CREATE TABLE servinexa_channel_controls_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_channel_controls_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_channel_controls_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
