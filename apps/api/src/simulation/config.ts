export interface SimulationCredentials {
  adminToken: string;
  operatorToken: string;
  chatToken: string;
  carrierToken: string;
  executionKey: Buffer;
  whatsappKey: Buffer;
  databasePassword: string;
}

export function simulationCredentials(
  env: NodeJS.ProcessEnv,
): SimulationCredentials {
  if (env.SERVINEXA_MODE !== "private_demo" || env.NODE_ENV !== "development")
    throw new Error("Explicit non-production private demo required");
  for (const name of [
    "GOOGLE_APPLICATION_CREDENTIALS",
    "OPENAI_API_KEY",
    "OIDC_CLIENT_SECRET",
    "OPERATOR_OIDC_CLIENT_SECRET",
    "WHATSAPP_ACCESS_TOKEN",
    "USSD_API_TOKEN",
  ])
    if (env[name]) throw new Error("Production/provider credentials forbidden");
  const secret = (name: string, prefix: string) => {
    const value = env[name] ?? "";
    if (!new RegExp("^" + prefix + "[a-f0-9]{64}$").test(value))
      throw new Error("Generated synthetic demo credential required: " + name);
    return value;
  };
  const values = [
    secret("DEMO_ADMIN_TOKEN", "demo-admin-"),
    secret("DEMO_OPERATOR_TOKEN", "demo-operator-"),
    secret("DEMO_CHAT_TOKEN", "demo-chat-"),
    secret("DEMO_CARRIER_TOKEN", "demo-carrier-"),
    secret("DEMO_EXECUTION_KEY", ""),
    secret("DEMO_WHATSAPP_KEY", ""),
    secret("POSTGRES_PASSWORD", "demo-database-"),
  ];
  if (new Set(values.map((value) => value.slice(-64))).size !== values.length)
    throw new Error("Independent demo credentials required");
  return {
    adminToken: values[0]!,
    operatorToken: values[1]!,
    chatToken: values[2]!,
    carrierToken: values[3]!,
    executionKey: Buffer.from(values[4]!, "hex"),
    whatsappKey: Buffer.from(values[5]!, "hex"),
    databasePassword: values[6]!,
  };
}
