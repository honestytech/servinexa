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

export interface SandboxHttpPolicy {
  enabled: boolean;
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
