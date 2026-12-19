import type { ExperienceDocument } from "./control-plane.js";

export interface OperationRunPolicy {
  enabled: boolean;
  verified_channel_admission_required: true;
  automatic_execution: false;
  read_only?: boolean;
}

export interface OperationRunRequest {
  document: ExperienceDocument;
  operation: "create" | "get" | "input" | "confirm" | "execute" | "recover";
  revision?: number;
  event?: string;
  turn_id?: string;
  input_digest?: string;
  confirmed?: boolean;
  invocation_id?: string;
}
export interface OperationRunView {
  mode: "registered_operations";
  run_id: string;
  revision: number;
  status: string;
  last_operation?: {
    capability_id: string;
    status: string;
    dispatched: boolean;
    error_code?: string;
  };
  interaction: {
    type: string;
    node_id: string;
    message: string;
    choices?: { id: string; label: string; enabled: boolean }[];
    sensitive?: boolean;
    input_type?: string;
  };
  pending?: {
    invocation_id: string;
    input_digest: string;
    capability_id: string;
    status: string | null;
    execution_allowed?: boolean;
  };
}
