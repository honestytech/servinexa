import { readFileSync, realpathSync, statSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readPublicUiFixture } from "../fixtures/ui-source.ts";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    readFileSync: vi.fn(actual.readFileSync),
    realpathSync: vi.fn(actual.realpathSync),
    statSync: vi.fn(actual.statSync),
  };
});

beforeEach(() => vi.clearAllMocks());

describe("protected public UI fixture reader", () => {
  it("returns public fixture text without exposing filesystem capabilities", () => {
    const text = readPublicUiFixture(
      "../demos/service-request.mock.json",
      "utf8",
    );
    expect(typeof text).toBe("string");
    expect(JSON.parse(text).experience.id).toBe("demo.service-request");
  });

  it.each([
    "/proc/self/environ",
    "../.env",
    "../demos/.env",
    "../demos/../.env",
    "../demos/../../.env",
    "../demos/../apps/api/src/app.ts",
    "../demos/service-request.mock.json/../../.env",
    "../demos/rent-service.tenant-http.json",
    "../demos/%2e%2e/.env",
    "..\\demos\\service-request.mock.json",
    "file:///proc/self/environ",
  ])(
    "rejects unapproved/private paths before touching the filesystem: %s",
    (filename) => {
      expect(() => readPublicUiFixture(filename, "utf8")).toThrow(
        "Only approved public UI fixtures",
      );
      expect(realpathSync).not.toHaveBeenCalled();
      expect(readFileSync).not.toHaveBeenCalled();
    },
  );

  it("rejects approved paths redirected through a symlink before reading them", () => {
    vi.mocked(realpathSync).mockReturnValueOnce("/outside/approved-tree/.env");
    expect(() =>
      readPublicUiFixture("../demos/service-request.mock.json", "utf8"),
    ).toThrow("approved real paths");
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it.each([
    { isFile: () => false, size: 0 },
    { isFile: () => true, size: 1024 * 1024 + 1 },
  ])("rejects non-files and oversized fixture reads", (metadata) => {
    vi.mocked(statSync).mockReturnValueOnce(
      metadata as ReturnType<typeof statSync>,
    );
    expect(() =>
      readPublicUiFixture("../demos/service-request.mock.json", "utf8"),
    ).toThrow("regular text files no larger than 1 MiB");
    expect(readFileSync).not.toHaveBeenCalled();
  });
});
