DO $$
BEGIN
  IF to_regclass('servinexa_meta_workflow_queue') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS servinexa_meta_workflow_queue_workspace_pending
      ON servinexa_meta_workflow_queue (tenant_id) WHERE state='pending';
    CREATE INDEX IF NOT EXISTS servinexa_meta_workflow_queue_peer_recovery
      ON servinexa_meta_workflow_queue (app_slot,tenant_id,application_id,connection_id,peer_hash,event_key)
      WHERE state='blocked' AND code='NATIVE_WHATSAPP_RECOVERY_REQUIRED';
  END IF;
  IF to_regclass('servinexa_meta_workflow_outbox') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS servinexa_meta_workflow_outbox_workspace_queued
      ON servinexa_meta_workflow_outbox (tenant_id) WHERE state='queued';
    CREATE INDEX IF NOT EXISTS servinexa_meta_workflow_outbox_peer_unresolved
      ON servinexa_meta_workflow_outbox (app_slot,tenant_id,application_id,connection_id,peer_hash)
      WHERE state IN ('queued','unknown');
  END IF;
  IF to_regclass('servinexa_managed_meta_bindings') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS servinexa_managed_meta_bindings_workspace
      ON servinexa_managed_meta_bindings (tenant_id,app_slot,application_id,connection_id);
  END IF;
  IF to_regclass('servinexa_managed_meta_work') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS servinexa_managed_meta_work_workspace
      ON servinexa_managed_meta_work (tenant_id);
  END IF;
END
$$;
