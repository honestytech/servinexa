import { expect, it, vi } from "vitest";
import type { StudioVersion } from "@servinexa/contracts";
import { loadControlPages } from "../lib/control-pages";

it("loads retained publications across the page boundary", async () => {
  const versions = Array.from(
    { length: 51 },
    (_, version) => ({ id: "version-" + version, version }) as StudioVersion,
  );
  const load = vi.fn(async (offset: number) => ({
    items: versions.slice(offset, offset + 50),
    total: versions.length,
    offset,
    limit: 50,
  }));
  expect(await loadControlPages(load)).toEqual(versions);
  expect(load.mock.calls).toEqual([[0], [50]]);
});

it("rejects an incomplete page instead of looping or claiming complete rollback history", async () => {
  await expect(
    loadControlPages(async (offset) => ({
      items: [],
      total: 1,
      offset,
      limit: 50,
    })),
  ).rejects.toThrow("CONTROL_PAGE_CHANGED");
});

it("rejects a publication inserted between offset pages rather than returning duplicate and missing choices", async () => {
  const load = vi.fn(async (offset: number) => ({
    items: [{ id: "version-2" }],
    total: offset ? 3 : 2,
    offset,
    limit: 1,
  }));
  await expect(loadControlPages(load)).rejects.toThrow("CONTROL_PAGE_CHANGED");
  expect(load.mock.calls).toEqual([[0], [1]]);
});
