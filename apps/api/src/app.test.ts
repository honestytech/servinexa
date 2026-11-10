import { expect, test } from "vitest";
import { createApp } from "./app.js";

test("API shell has no application execution routes", async () => {
  const app = createApp();
  try {
    expect((await app.inject("/health")).json()).toEqual({
      status: "ok",
      phase: "migration-foundation",
    });
    expect(
      (await app.inject({ method: "POST", url: "/invocations" })).statusCode,
    ).toBe(404);
  } finally {
    await app.close();
  }
});
