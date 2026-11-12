-- Optional, explicitly provisioned only. Never remove replay fences to reclaim capacity.
CREATE TABLE servinexa_runtime_replay_fences (
  kind char(1) NOT NULL CHECK(kind IN ('c','e','i','k')),
  id varchar(64) NOT NULL,
  PRIMARY KEY(kind,id)
);
CREATE TRIGGER servinexa_runtime_replay_fences_immutable BEFORE UPDATE OR DELETE
  ON servinexa_runtime_replay_fences FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
CREATE TRIGGER servinexa_runtime_replay_fences_no_truncate BEFORE TRUNCATE
  ON servinexa_runtime_replay_fences FOR EACH STATEMENT EXECUTE FUNCTION studio_immutable_record();
CREATE TABLE servinexa_runtime_retention_capacity (
  singleton boolean PRIMARY KEY CHECK(singleton),
  used bigint NOT NULL CHECK(used >= 0)
);
INSERT INTO servinexa_runtime_retention_capacity VALUES(true,0);

CREATE FUNCTION servinexa_runtime_replay_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Runtime replay fencing requires read committed isolation';
  END IF;
  IF TG_TABLE_NAME = 'runtime_conversations' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('servinexa.retention:c:'||NEW.id,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('servinexa.retention:e:'||NEW.execution_id,0));
    IF EXISTS(SELECT 1 FROM servinexa_runtime_replay_fences
      WHERE (kind='c' AND id=NEW.id) OR (kind='e' AND id=NEW.execution_id)) THEN
      RAISE EXCEPTION 'Runtime history purged; replay refused' USING ERRCODE='23514';
    END IF;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended('servinexa.retention:i:'||NEW.id,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('servinexa.retention:k:'||NEW.idempotency_key,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('servinexa.retention:c:'||NEW.conversation_id,0));
    IF EXISTS(SELECT 1 FROM servinexa_runtime_replay_fences
      WHERE (kind='i' AND id=NEW.id) OR (kind='k' AND id=NEW.idempotency_key)
      OR (kind='c' AND id=NEW.conversation_id)) THEN
      RAISE EXCEPTION 'Runtime history purged; replay refused' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER servinexa_runtime_conversation_replay_guard BEFORE INSERT OR UPDATE
  ON runtime_conversations FOR EACH ROW EXECUTE FUNCTION servinexa_runtime_replay_guard();
CREATE TRIGGER servinexa_runtime_invocation_replay_guard BEFORE INSERT OR UPDATE
  ON runtime_invocations FOR EACH ROW EXECUTE FUNCTION servinexa_runtime_replay_guard();
CREATE INDEX servinexa_runtime_retention_age
  ON runtime_conversations(tenant_id,updated_at,id);
CREATE INDEX servinexa_runtime_retention_invocations
  ON runtime_invocations(conversation_id,id);
CREATE INDEX servinexa_runtime_retention_confirmations
  ON runtime_confirmations(invocation_id,id);
CREATE INDEX servinexa_runtime_retention_channel_app ON connect_channel_sessions(application_id);
CREATE INDEX servinexa_runtime_retention_ussd_app ON connect_ussd_sessions(application_id);
