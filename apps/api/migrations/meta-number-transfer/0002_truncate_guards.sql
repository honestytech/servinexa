CREATE FUNCTION servinexa_meta_number_transfer_forbid_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Immutable Meta number transfer records cannot be truncated';
END;
$$;

CREATE TABLE servinexa_meta_number_transfer_guard_metadata (
  singleton boolean PRIMARY KEY CHECK(singleton),
  digest text NOT NULL CHECK(digest ~ '^[a-f0-9]{64}$')
);
CREATE TRIGGER servinexa_meta_number_transfer_guard_metadata_immutable
  BEFORE UPDATE OR DELETE ON servinexa_meta_number_transfer_guard_metadata
  FOR EACH ROW EXECUTE FUNCTION studio_immutable_record();

CREATE TRIGGER servinexa_meta_number_transfers_no_truncate
  BEFORE TRUNCATE ON servinexa_meta_number_transfers
  FOR EACH STATEMENT EXECUTE FUNCTION servinexa_meta_number_transfer_forbid_truncate();
CREATE TRIGGER servinexa_meta_number_transfer_metadata_no_truncate
  BEFORE TRUNCATE ON servinexa_meta_number_transfer_metadata
  FOR EACH STATEMENT EXECUTE FUNCTION servinexa_meta_number_transfer_forbid_truncate();
CREATE TRIGGER servinexa_meta_number_transfer_guard_metadata_no_truncate
  BEFORE TRUNCATE ON servinexa_meta_number_transfer_guard_metadata
  FOR EACH STATEMENT EXECUTE FUNCTION servinexa_meta_number_transfer_forbid_truncate();

ALTER TABLE servinexa_meta_number_transfers ENABLE ALWAYS TRIGGER servinexa_meta_number_transfers_no_truncate;
ALTER TABLE servinexa_meta_number_transfer_metadata ENABLE ALWAYS TRIGGER servinexa_meta_number_transfer_metadata_no_truncate;
ALTER TABLE servinexa_meta_number_transfer_guard_metadata ENABLE ALWAYS TRIGGER servinexa_meta_number_transfer_guard_metadata_no_truncate;
