import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountMenu } from "../components/account-menu";
import { render } from "./render";

function setup() {
  render(
    <>
      <AccountMenu
        workspace="Local fixture"
        role="Developer"
        onSignOut={vi.fn()}
      >
        <button type="button">Set up email sign-in</button>
      </AccountMenu>
      <p>Outside</p>
    </>,
  );
  const toggle = screen.getByRole("button", { name: /^Account: workspace/ });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  return toggle;
}
function addDialog(modal: boolean) {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", String(modal));
  document.body.append(dialog);
  return dialog;
}

describe("account menu dismissal", () => {
  it("closes when focus leaves the menu, but not into a modal", () => {
    const toggle = setup();
    const modal = addDialog(true);
    const inside = document.createElement("button");
    modal.append(inside);
    fireEvent.blur(screen.getByRole("button", { name: "Sign out" }), {
      relatedTarget: inside,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    modal.remove();
    const outside = document.createElement("button");
    document.body.append(outside);
    fireEvent.blur(screen.getByRole("button", { name: "Sign out" }), {
      relatedTarget: outside,
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    outside.remove();
  });
  it("stays open behind a modal, backdrop clicks and Escape included", () => {
    const toggle = setup();
    const modal = addDialog(true);
    fireEvent.pointerDown(screen.getByText("Outside"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    modal.remove();
    fireEvent.pointerDown(screen.getByText("Outside"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
  it("closes around non-modal canvas editors and returns focus on Escape", () => {
    const toggle = setup();
    const editor = addDialog(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    fireEvent.pointerDown(editor);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    editor.remove();
  });
});
