import type { DocumentApi } from "@servinexa/api-client";

export function metaReviewApi(
  expired: () => void,
): Pick<DocumentApi, "request"> {
  return {
    async request<T>(
      path: string,
      body?: unknown,
      method?: string,
    ): Promise<T> {
      if (
        !/^\/meta-review(?:\/(?:login|logout|session|confirmations|send))?$/.test(
          path,
        )
      )
        throw new Error("Reviewer request outside dedicated sandbox");
      const base = process.env.NEXT_PUBLIC_SERVINEXA_OPERATOR_BASE_PATH ?? "";
      const response = await fetch(`${base}/servinexa-api/control/api${path}`, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        credentials: "same-origin",
        cache: "no-store",
        ...(body === undefined
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
      if (!response.ok) {
        if (response.status === 401) expired();
        throw new Error("Reviewer request unavailable");
      }
      return response.json() as Promise<T>;
    },
  };
}
