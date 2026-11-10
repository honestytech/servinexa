export interface JsonApi {
  request<T>(path: string, body?: unknown, method?: string): Promise<T>;
}
export interface DocumentApi extends JsonApi {
  upload<T>(path: string, file: File): Promise<T>;
  download(path: string, filename: string): Promise<void>;
}
export interface ApplicationApi extends DocumentApi {
  forApplication(id: string | null): ApplicationApi;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
export class Api implements ApplicationApi {
  constructor(
    private token: string,
    private base = process.env.NEXT_PUBLIC_API_BASE || "/backend",
    private applicationId: string | null = null,
  ) {}
  forApplication(id: string | null): Api {
    return new Api(this.token, this.base, id);
  }
  async request<T>(
    path: string,
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(
        `${this.base.replace(/\/$/, "")}/admin/api${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json",
            ...(/^\/ai\/(?:propose|explain)$/.test(path)
              ? { "Idempotency-Key": crypto.randomUUID() }
              : {}),
            ...(this.applicationId &&
            !/^\/(?:me|apps|onboarding|ai\/credits)(?:\/|$|\?)/.test(path)
              ? { "X-USSD-Application-ID": this.applicationId }
              : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          cache: "no-store",
        },
      );
    } catch {
      throw new ApiError(
        0,
        "Cannot reach the backend. Check its address and connection.",
      );
    }
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiError(
        response.status,
        response.ok
          ? "Backend returned invalid JSON."
          : `Backend request failed (HTTP ${response.status}).`,
      );
    }
    if (!response.ok) {
      const detail =
        data && typeof data === "object"
          ? (data as Record<string, unknown>).error ||
            (data as Record<string, unknown>).message ||
            (data as Record<string, unknown>).detail
          : null;
      const messages: Record<number, string> = {
        401: "Token rejected or expired. Sign out and sign in with a valid token.",
        403: "Your role does not permit this action.",
        402: "Insufficient AI credits. Ask your operator to fund your balance.",
        409: "Version conflict. Reload the published menu, then review and reapply your changes.",
        503: "AI unavailable. The self-hosted model may not be running.",
      };
      if (
        /^\/(?:onboarding|customers|ai)(?:\/|$)/.test(path) &&
        typeof detail === "string"
      ) {
        throw new ApiError(response.status, detail);
      }
      if (
        response.status === 403 &&
        typeof detail === "string" &&
        detail.includes("verification approval")
      )
        throw new ApiError(403, detail);
      if (response.status === 409 && /^\/apps(?:\/|$)/.test(path)) {
        throw new ApiError(
          409,
          typeof detail === "string"
            ? detail
            : "App conflict. The shortcode may already be assigned.",
        );
      }
      if (
        response.status === 409 &&
        method === "DELETE" &&
        /^\/drafts\//.test(path)
      ) {
        throw new ApiError(
          409,
          typeof detail === "string"
            ? detail
            : "Published drafts cannot be deleted.",
        );
      }
      throw new ApiError(
        response.status,
        messages[response.status] ||
          (typeof detail === "string"
            ? detail
            : `Backend request failed (HTTP ${response.status}).`),
      );
    }
    return data as T;
  }
  async upload<T>(path: string, file: File): Promise<T> {
    let response: Response;
    try {
      response = await fetch(
        `${this.base.replace(/\/$/, "")}/admin/api${path}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${this.token}` },
          body: file,
          cache: "no-store",
        },
      );
    } catch {
      throw new ApiError(0, "Document upload could not reach the backend.");
    }
    const result = await response.json();
    if (!response.ok)
      throw new ApiError(
        response.status,
        typeof result.detail === "string"
          ? result.detail
          : "Document upload failed.",
      );
    return result as T;
  }
  async download(path: string, filename: string) {
    const response = await fetch(
      `${this.base.replace(/\/$/, "")}/admin/api${path}`,
      {
        headers: { Authorization: `Bearer ${this.token}` },
        cache: "no-store",
      },
    );
    if (!response.ok)
      throw new ApiError(
        response.status,
        "Document download failed or retention has ended.",
      );
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "An unexpected error occurred.";
}
