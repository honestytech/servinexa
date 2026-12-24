import type { Page } from "@servinexa/contracts";

export async function loadControlPages<T extends { id: string }>(
  load: (offset: number, cursor?: string) => Promise<Page<T>>,
): Promise<T[]> {
  const items: T[] = [];
  let offset = 0;
  let total: number | undefined;
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = cursor ? await load(offset, cursor) : await load(offset);
    if (total !== undefined && page.total !== total)
      throw new Error("CONTROL_PAGE_CHANGED");
    total = page.total;
    if (!page.items.length && offset < page.total)
      throw new Error("CONTROL_PAGE_CHANGED");
    for (const item of page.items) {
      if (seen.has(item.id)) throw new Error("CONTROL_PAGE_CHANGED");
      seen.add(item.id);
    }
    items.push(...page.items);
    offset += page.items.length;
    if (!(offset < page.total)) return items;
    cursor = page.next_cursor;
  }
}
