export function metaNumberTransfers(
  env: NodeJS.ProcessEnv,
  ingressConfigured: boolean,
): true | undefined {
  const mode = env.SERVINEXA_META_NUMBER_TRANSFERS ?? "disabled";
  if (mode === "disabled") {
    if (env.SERVINEXA_META_NUMBER_TRANSFERS_APPROVED)
      throw new Error("Meta number-transfer approval supplied while disabled");
    return undefined;
  }
  if (
    mode !== "approved" ||
    !ingressConfigured ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_META_NUMBER_TRANSFERS_APPROVED !== env.DEPLOY_ID
  )
    throw new Error("Explicit Meta number-transfer deployment approval required");
  return true;
}
