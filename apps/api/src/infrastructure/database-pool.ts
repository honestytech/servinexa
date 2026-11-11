import { Pool, type PoolClient, type PoolConfig } from "pg";

type Connected = Parameters<Pool["connect"]>[0];

export class DatabaseBusy extends Error {
  readonly code = "DATABASE_BUSY";
  constructor() {
    super("DATABASE_BUSY");
  }
}

export class BoundedPostgresPool extends Pool {
  constructor(
    config: PoolConfig,
    readonly maximumWaiting: number,
  ) {
    super({
      connectionTimeoutMillis: 3000,
      statement_timeout: 10000,
      lock_timeout: 3000,
      ...config,
    });
    if (
      !Number.isSafeInteger(maximumWaiting) ||
      maximumWaiting < 1 ||
      maximumWaiting > 256
    )
      throw new Error("Bounded database waiting budget required");
  }
  override connect(): Promise<PoolClient>;
  override connect(callback: Connected): void;
  override connect(callback?: Connected): Promise<PoolClient> | void {
    if (this.waitingCount < this.maximumWaiting)
      return callback ? super.connect(callback) : super.connect();
    const error = new DatabaseBusy();
    if (callback) {
      queueMicrotask(() => callback(error, undefined, () => {}));
      return;
    }
    return Promise.reject(error);
  }
}
