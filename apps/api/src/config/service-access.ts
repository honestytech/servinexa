export function serviceAccessEnabled(environment: NodeJS.ProcessEnv): boolean {
  const selection = environment.SERVINEXA_SERVICE_ACCESS ?? "disabled";
  if (selection === "disabled") return false;
  if (
    selection !== "read_only_metadata" ||
    environment.SERVINEXA_AUTH_MODE !== "google"
  )
    throw new Error(
      "Service access requires explicit Google read-only metadata selection",
    );
  return true;
}
