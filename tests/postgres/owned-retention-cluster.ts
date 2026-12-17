import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { Pool, type PoolConfig } from "pg";

export function createOwnedRetentionPool(options: PoolConfig) {
  const pool = new Pool(options);
  const disconnected = new Set<Promise<void>>();
  pool.on("connect", (client) => {
    const closed = new Promise<void>((resolve) => {
      client.once("end", () => {
        disconnected.delete(closed);
        resolve();
      });
    });
    disconnected.add(closed);
  });
  return {
    pool,
    async close() {
      // pg-pool can resolve end() before its removed clients finish disconnecting.
      await pool.end();
      await Promise.all(disconnected);
    },
  };
}

export interface OwnedRetentionCluster {
  databaseUrl: string;
  schemaDatabaseUrl: string;
  close(): void;
}

export async function createOwnedRetentionCluster(): Promise<OwnedRetentionCluster> {
  const directory = path.resolve("test-results/runtime-retention-owned", randomUUID());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const data = path.join(directory, "data");
  let started = false, closed = false;
  const close = () => {
    if (closed) return;
    if (started || existsSync(path.join(data, "postmaster.pid")))
      execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], { stdio: "pipe" });
    rmSync(directory, { recursive: true, force: true });
    closed = true;
  };
  try {
    const reservation = net.createServer();
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.listen(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    if (!address || typeof address === "string") throw new Error("Fixture port unavailable");
    const port = address.port;
    await new Promise<void>((resolve, reject) =>
      reservation.close((error) => error ? reject(error) : resolve()));
    execFileSync("initdb", ["-D", data, "-U", "servinexa_fixture",
      "--auth-local=trust", "--auth-host=trust", "--no-locale", "--encoding=UTF8"],
    { stdio: "pipe" });
    execFileSync("pg_ctl", ["-D", data, "-l", path.join(directory, "postgres.log"),
      "-o", `-h 127.0.0.1 -p ${port} -k ''`, "-w", "start"], { stdio: "pipe" });
    started = true;
    const base = `postgresql://servinexa_fixture@127.0.0.1:${port}/`;
    const { pool, close: closePool } = createOwnedRetentionPool({
      connectionString: base + "postgres",
      ssl: false,
    });
    try {
      await pool.query("CREATE DATABASE servinexa_phase2");
      await pool.query("CREATE ROLE servinexa_demo LOGIN");
      await pool.query("CREATE DATABASE servinexa_demo OWNER servinexa_demo");
    } finally {
      await closePool();
    }
    console.log(`Separate owned retention schema cluster ready on loopback port ${port}.`);
    return {
      databaseUrl: base + "servinexa_phase2",
      schemaDatabaseUrl: `postgresql://servinexa_demo@127.0.0.1:${port}/servinexa_demo`,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
