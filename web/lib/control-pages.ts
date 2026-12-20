import type { Page } from "@servinexa/contracts";

export async function loadControlPages<T>(
  load: (offset: number) => Promise<Page<T>>,
): Promise<T[]> {
  const items: T[] = [];
  let offset = 0;
  let total: number | undefined;
  for (;;) {
    const page = await load(offset);
    if (total !== undefined && page.total !== total)
      throw new Error("CONTROL_PAGE_CHANGED");
    total = page.total;
    if (!page.items.length && offset < page.total)
      throw new Error("CONTROL_PAGE_CHANGED");
    items.push(...page.items);
    offset += page.items.length;
    if (!(offset < page.total)) return items;
  }
}
