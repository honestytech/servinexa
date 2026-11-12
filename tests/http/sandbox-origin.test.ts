import { Resolver } from "node:dns/promises";
import { afterEach, expect, it, vi } from "vitest";
import { resolveSandboxOrigin } from "../../apps/api/src/infrastructure/sandbox-origin.js";
import { sandboxHttpConfiguration } from "../../apps/api/src/config/sandbox-http.js";

afterEach(() => vi.restoreAllMocks());

it("resolves and pins every public IPv4 answer without requiring a hostname allowlist", async () => {
  const resolve = vi
    .spyOn(Resolver.prototype, "resolve4")
    .mockResolvedValue(["8.8.8.8", "1.1.1.1"]);
  expect(
    await resolveSandboxOrigin("https://customer.example.test/v1"),
  ).toEqual({
    origin: "https://customer.example.test",
    addresses: ["1.1.1.1", "8.8.8.8"],
  });
  expect(resolve).toHaveBeenCalledOnce();
  expect(resolve).toHaveBeenCalledWith("customer.example.test");
});

it.each([
  "http://customer.example.test",
  "https://customer.example.test:8443",
  "https://key@customer.example.test",
  "https://customer.example.test/#secret",
  "https://localhost",
  "https://service.internal",
  "https://metadata.google.internal",
  "https://127.0.0.1",
  "https://169.254.169.254",
  "https://10.0.0.1",
  "https://[::1]",
  "https://2130706433",
])("rejects unsafe authority before resolving %s", async (url) => {
  const resolve = vi.spyOn(Resolver.prototype, "resolve4");
  await expect(resolveSandboxOrigin(url)).rejects.toMatchObject({
    code: "SANDBOX_TEST_ORIGIN_DENIED",
  });
  expect(resolve).not.toHaveBeenCalled();
});

it.each([
  [],
  ["8.8.8.8", "127.0.0.1"],
  ["10.0.0.1"],
  ["169.254.169.254"],
  ["2001:4860:4860::8888"],
])(
  "rejects empty, mixed private and unsupported DNS answers without falling back",
  async (...addresses) => {
    const resolve = vi
      .spyOn(Resolver.prototype, "resolve4")
      .mockResolvedValue(addresses);
    await expect(
      resolveSandboxOrigin("https://customer.example.test"),
    ).rejects.toMatchObject({ code: "SANDBOX_TEST_ORIGIN_DENIED" });
    expect(resolve).toHaveBeenCalledOnce();
  },
);

it("bounds concurrent DNS work and releases capacity after completion", async () => {
  const complete: ((addresses: string[]) => void)[] = [];
  vi.spyOn(Resolver.prototype, "resolve4").mockImplementation(
    () => new Promise((resolve) => complete.push(resolve)),
  );
  const pending = Array.from({ length: 4 }, () =>
    resolveSandboxOrigin("https://customer.example.test"),
  );
  await expect(
    resolveSandboxOrigin("https://fifth.example.test"),
  ).rejects.toMatchObject({ status: 429 });
  for (const resolve of complete) resolve(["8.8.8.8"]);
  await Promise.all(pending);
  vi.spyOn(Resolver.prototype, "resolve4").mockResolvedValue(["8.8.8.8"]);
  await expect(
    resolveSandboxOrigin("https://next.example.test"),
  ).resolves.toMatchObject({ addresses: ["8.8.8.8"] });
});

it("requires explicit self-service activation and an independent key but no customer hostname", () => {
  const env = {
    SERVINEXA_SANDBOX_HTTP: "bounded_public_https",
    SERVINEXA_SANDBOX_HTTP_KEY: "a".repeat(64),
  };
  expect(sandboxHttpConfiguration(env)).toMatchObject({
    selfService: true,
    origins: [],
  });
  expect(() =>
    sandboxHttpConfiguration({
      ...env,
      SERVINEXA_EXECUTION_KEY: env.SERVINEXA_SANDBOX_HTTP_KEY,
    }),
  ).toThrow("Independent");
  expect(() =>
    sandboxHttpConfiguration({
      ...env,
      SERVINEXA_SANDBOX_HTTP: "bounded_https",
    }),
  ).toThrow("Exact public HTTPS");
});
