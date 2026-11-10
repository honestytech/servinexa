export interface SandboxLimits {
  applications: number;
  preview_starts_per_day: number;
  preview_requests_per_minute: number;
  drafts_per_application: number;
  storage_bytes: number;
}

export interface SandboxUsage {
  limits: SandboxLimits | null;
  applications: number;
  preview_starts: number;
  preview_requests: number;
  storage_bytes: number;
  day_resets_at: number;
  minute_resets_at: number;
}

export const DEFAULT_SANDBOX_LIMITS: Readonly<SandboxLimits> = Object.freeze({
  applications: 3,
  preview_starts_per_day: 100,
  preview_requests_per_minute: 60,
  drafts_per_application: 20,
  storage_bytes: 20 * 1024 * 1024,
});
