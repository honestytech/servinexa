export interface SandboxHttpTestRequest {
  test_id: string;
  confirmed: true;
  /** Lossless JSON object text, preserving bigint and explicit float values. */
  inputs: string;
}

export interface SandboxHttpTestResult {
  test_id: string;
  environment: "sandbox";
  status: "started" | "succeeded" | "failed" | "pending" | "unknown";
  replay: boolean;
}

export type SandboxWorkflowRequest = {
  operation_id: string;
} & (
  | { operation: "create" }
  | { operation: "input"; event: string; revision: number }
  | {
      operation: "execute";
      confirmed: true;
      invocation_id: string;
      input_digest: string;
      revision: number;
    }
);

export interface SandboxWorkflowView {
  revision: number;
  status: "waiting" | "completed" | "pending";
  node_id: string;
  type: "menu" | "collect" | "end" | "confirmation" | "pending";
  message: string;
  input_type?: import("./models.js").ScalarSchema["type"];
  choices?: { id: string; label: string; enabled: boolean }[];
  pending?: {
    invocation_id: string;
    input_digest: string;
    capability_id: string;
    status: string | null;
  };
}

export interface SandboxWorkflowResult {
  mode: "sandbox_http";
  run_id: string;
  version_id: string;
  view: SandboxWorkflowView | null;
  operation?: SandboxHttpTestResult;
}

export interface SandboxHttpPolicy {
  enabled: boolean;
  self_service?: boolean;
  origins: string[];
  egress: { origin: string; addresses: string[] }[];
  limits: {
    tests_per_day: number;
    tests_per_minute: number;
    stored_tests: number;
    storage_bytes: number;
    credentials: number;
  };
}
