import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceNavigation } from "../lib/use-workspace-navigation";

type Listener = () => void;
const queries = new Map<
  string,
  { matches: boolean; listeners: Set<Listener> }
>();

function mockViewport(width: number) {
  for (const [query, entry] of queries) {
    const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1]);
    entry.matches = width <= max;
  }
}

function installMatchMedia(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    if (!queries.has(query)) {
      const max = Number(/max-width:\s*(\d+)px/.exec(query)?.[1]);
      queries.set(query, { matches: width <= max, listeners: new Set() });
    }
    const entry = queries.get(query)!;
    return {
      get matches() {
        return entry.matches;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, listener: Listener) =>
        entry.listeners.add(listener),
      removeEventListener: (_: string, listener: Listener) =>
        entry.listeners.delete(listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList;
  });
}

function resize(width: number) {
  mockViewport(width);
  act(() => {
    for (const entry of queries.values())
      entry.listeners.forEach((listener) => listener());
  });
}

function Shell() {
  const navigation = useWorkspaceNavigation();
  const opener = (
    <button
      aria-label="Open navigation"
      aria-controls="workspace-navigation"
      aria-expanded={navigation.mobileOpen}
      onClick={() => navigation.setMobileOpen(true)}
    />
  );
  return (
    <>
      {!navigation.isPhone && <header>{opener}</header>}
      {navigation.isPhone && <nav aria-label="Section">{opener}</nav>}
      <div ref={navigation.sidebar} id="workspace-navigation">
        <button>Close navigation</button>
      </div>
    </>
  );
}

describe("workspace navigation drawer", () => {
  afterEach(() => queries.clear());

  it.each([
    [700, 390],
    [390, 700],
  ])(
    "returns focus to the rendered navigation button after crossing 600 px (%i → %i px)",
    (from, to) => {
      installMatchMedia(from);
      render(<Shell />);
      const first = screen.getByRole("button", { name: "Open navigation" });
      first.focus();
      fireEvent.click(first);
      expect(first).toHaveAttribute("aria-expanded", "true");
      resize(to);
      // The button that opened the drawer is gone; another one replaced it.
      expect(first.isConnected).toBe(false);
      fireEvent.keyDown(document, { key: "Escape" });
      const opener = screen.getByRole("button", { name: "Open navigation" });
      expect(opener).toHaveAttribute("aria-expanded", "false");
      expect(opener).toHaveFocus();
    },
  );
});
