import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { render } from "./render";
import { JumpPalette, type JumpItem } from "../components/jump-palette";

function items(run = vi.fn()): JumpItem[] {
  return [
    { id: "page:overview", group: "Pages", label: "Overview", run: () => run("overview") },
    { id: "page:billing", group: "Pages", label: "Billing & usage", run: () => run("billing") },
    { id: "app:rent", group: "Apps", label: "Rent collection", hint: "4308", run: () => run("rent") },
    { id: "step:entry", group: "Menu steps", label: "entry", hint: "Choose a service", run: () => run("entry") },
  ];
}

function setup() {
  const run = vi.fn();
  const onClose = vi.fn();
  render(<JumpPalette items={items(run)} onClose={onClose} />);
  const input = screen.getByRole("combobox", { name: "Jump to an app, page or menu step" });
  return { run, onClose, input };
}

describe("jump palette", () => {
  it("focuses the search field and lists every destination with its group", () => {
    const { input } = setup();
    expect(input).toHaveFocus();
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("Overview"),
      expect.stringContaining("Billing & usage"),
      expect.stringContaining("Rent collection"),
      expect.stringContaining("entry"),
    ]);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
  });

  it("filters by word starts in labels and hints, ignoring case and accents", () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: "BILL" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "servíce" } });
    expect(screen.getByRole("option")).toHaveTextContent("entry");
    fireEvent.change(input, { target: { value: "4308" } });
    expect(screen.getByRole("option")).toHaveTextContent("Rent collection");
  });

  it("moves with the arrow keys, wraps around and opens the active result on Enter", () => {
    const { input, run, onClose } = setup();
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getAllByRole("option")[3]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("billing");
  });

  it("opens a result on click and reports when nothing matches", () => {
    const { input, run } = setup();
    fireEvent.click(screen.getByRole("option", { name: /Rent collection/ }));
    expect(run).toHaveBeenCalledWith("rent");
    fireEvent.change(input, { target: { value: "nothing here" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("No app, page or menu step matches “nothing here”.");
    expect(input).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
