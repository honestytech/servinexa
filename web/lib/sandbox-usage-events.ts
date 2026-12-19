import { ApiError, ControlClient } from "@servinexa/api-client";

export const sandboxUsageChanged = "servinexa:sandbox-usage-changed";

// Observe responses only; admission and enforcement remain server-authoritative.
export class WorkspaceControlClient extends ControlClient {
  override async request<T>(
    path: string,
    data?: unknown,
    method = data === undefined ? "GET" : "POST",
    signal?: AbortSignal,
    admissionProof?: string,
  ): Promise<T> {
    try {
      const result = await super.request<T>(
        path,
        data,
        method,
        signal,
        admissionProof,
      );
      if (method !== "GET") this.changed();
      return result;
    } catch (error) {
      if (
        error instanceof ApiError &&
        /^SANDBOX_.*_LIMIT$/.test(error.message)
      ) {
        void this.sandboxUsage().catch(() => {});
        this.changed();
      }
      throw error;
    }
  }
  private changed() {
    if (typeof window !== "undefined")
      window.dispatchEvent(
        new CustomEvent(sandboxUsageChanged, { detail: this }),
      );
  }
}
