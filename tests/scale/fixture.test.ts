import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { boundedInteger, fixtureUrl, ownedPool, workers } from "./fixture.ts";

const names = [
  "NODE_ENV",
  "SERVINEXA_TEST_DATABASE_URL",
  "SERVINEXA_SCALE_CONCURRENCY",
] as const;
const original = Object.fromEntries(
  names.map((name) => [name, process.env[name]]),
);
afterEach(() => {
  for (const name of names) {
    if (original[name] === undefined) delete process.env[name];
    else process.env[name] = original[name];
  }
});

test("scale fixture refuses external, credentialed and persistent database targets", () => {
  delete process.env.NODE_ENV;
  for (const value of [
    undefined,
    "postgresql://real@db.example.test/live",
    "postgresql://servinexa_fixture@localhost:55555/servinexa_phase2",
    "postgresql://servinexa_fixture:synthetic@127.0.0.1:55555/servinexa_phase2",
    "postgresql://servinexa_fixture@127.0.0.1:56158/servinexa_phase2",
    "postgresql://servinexa_fixture@127.0.0.1:55555/servinexa_phase2?sslmode=require",
  ]) {
    if (value === undefined) delete process.env.SERVINEXA_TEST_DATABASE_URL;
    else process.env.SERVINEXA_TEST_DATABASE_URL = value;
    assert.throws(fixtureUrl);
  }
  process.env.SERVINEXA_TEST_DATABASE_URL =
    "postgresql://servinexa_fixture@127.0.0.1:55555/servinexa_phase2";
  assert.equal(fixtureUrl(), process.env.SERVINEXA_TEST_DATABASE_URL);
  process.env.NODE_ENV = "production";
  assert.throws(fixtureUrl);
  assert.throws(() => ownedPool("public", 2));
});

test("scale controls reject invalid and excessive worker counts before any database connection", () => {
  for (const value of [
    "0",
    "-1",
    "1.5",
    "2e1",
    "999999999999999999999",
    "5",
    " 4",
  ]) {
    process.env.SERVINEXA_SCALE_CONCURRENCY = value;
    assert.throws(() => boundedInteger("SERVINEXA_SCALE_CONCURRENCY", 4, 2, 4));
  }
  process.env.SERVINEXA_SCALE_CONCURRENCY = "4";
  assert.equal(boundedInteger("SERVINEXA_SCALE_CONCURRENCY", 4, 2, 4), 4);
});

test("scale workers bound concurrent work and drain in-flight jobs before propagating failure", async () => {
  let active = 0,
    highWater = 0;
  const completed: number[] = [];
  await assert.rejects(
    workers([0, 1, 2, 3, 4, 5, 6], 2, async (value) => {
      active++;
      highWater = Math.max(highWater, active);
      try {
        await new Promise<void>((resolve) => setImmediate(resolve));
        completed.push(value);
        if (value === 1) throw new Error("Synthetic bounded worker failure");
      } finally {
        active--;
      }
    }),
    /Synthetic bounded worker failure/,
  );
  assert.equal(highWater, 2);
  assert.equal(active, 0);
  assert.equal(completed.length, 7);
});
