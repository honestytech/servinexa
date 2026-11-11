export interface DatabaseCapacity {
  connections: number;
  waiting: number;
}

export function databaseCapacity(env: NodeJS.ProcessEnv): DatabaseCapacity {
  const connections = Number(env.SERVINEXA_DATABASE_POOL_MAX ?? "8");
  const waiting = Number(env.SERVINEXA_DATABASE_POOL_WAITING ?? "32");
  if (
    !Number.isSafeInteger(connections) ||
    connections < 2 ||
    connections > 64 ||
    !Number.isSafeInteger(waiting) ||
    waiting < 1 ||
    waiting > 256
  )
    throw new Error("Bounded database connection and waiting budgets required");
  return { connections, waiting };
}
