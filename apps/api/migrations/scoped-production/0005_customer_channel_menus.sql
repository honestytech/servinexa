-- Keep channel ownership while allowing immutable menu versions on the same asset.
DROP INDEX connect_binding_account;
CREATE UNIQUE INDEX connect_binding_account ON connect_bindings((document::jsonb->>'account_id'))
  WHERE document::jsonb->>'account_id' IS NOT NULL
    AND document::jsonb->>'account_mode' IS DISTINCT FROM 'business_owned';
CREATE UNIQUE INDEX connect_binding_account_version ON connect_bindings((document::jsonb->>'account_id'),version_id)
  WHERE document::jsonb->>'account_mode'='business_owned';
DROP INDEX connect_binding_code;
CREATE UNIQUE INDEX connect_binding_code ON connect_bindings(tenant_id,service_key,version_id)
  WHERE service_key IS NOT NULL;

CREATE FUNCTION connect_channel_owner_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  asset text;
  channel text;
BEGIN
  IF TG_OP='UPDATE' AND (
    NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR
    NEW.application_id IS DISTINCT FROM OLD.application_id OR
    NEW.version_id IS DISTINCT FROM OLD.version_id OR
    NEW.service_key IS DISTINCT FROM OLD.service_key OR
    NEW.document::jsonb->>'account_id' IS DISTINCT FROM OLD.document::jsonb->>'account_id' OR
    NEW.document::jsonb->>'channel' IS DISTINCT FROM OLD.document::jsonb->>'channel'
  ) THEN
    RAISE EXCEPTION 'channel binding identity is immutable';
  END IF;
  channel := NEW.document::jsonb->>'channel';
  IF channel='whatsapp' THEN
    asset := NEW.document::jsonb->>'account_id';
    IF asset IS NULL THEN RETURN NEW; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('connect.whatsapp.' || asset,770623));
    IF EXISTS (SELECT 1 FROM connect_bindings b
      WHERE b.id<>NEW.id AND b.document::jsonb->>'account_id'=asset
        AND (b.tenant_id IS DISTINCT FROM NEW.tenant_id OR b.application_id<>NEW.application_id)) THEN
      RAISE EXCEPTION 'channel account belongs to another application'
        USING ERRCODE='23505',CONSTRAINT='connect_binding_account';
    END IF;
  ELSIF channel='ussd' AND NEW.service_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('connect.ussd.' || NEW.tenant_id || '.' || NEW.service_key,770623));
    IF EXISTS (SELECT 1 FROM connect_bindings b
      WHERE b.id<>NEW.id AND b.tenant_id=NEW.tenant_id AND b.service_key=NEW.service_key
        AND b.application_id<>NEW.application_id) THEN
      RAISE EXCEPTION 'USSD service belongs to another application'
        USING ERRCODE='23505',CONSTRAINT='connect_binding_code';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER connect_channel_owner BEFORE INSERT OR UPDATE ON connect_bindings
  FOR EACH ROW EXECUTE FUNCTION connect_channel_owner_guard();

CREATE TABLE servinexa_customer_channel_menu_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL
);
CREATE TRIGGER servinexa_customer_channel_menu_metadata_immutable BEFORE UPDATE OR DELETE
  ON servinexa_customer_channel_menu_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();
