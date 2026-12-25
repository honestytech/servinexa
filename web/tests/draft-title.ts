import { fireEvent, screen, within } from "@testing-library/react";

/** The draft title is named in the Save menu draft dialog (approved canvas,
 * DlgSaveDraft); the Menu Studio header no longer has an inline field. */
export function openSaveDraft() {
  const toolbar = document.querySelector<HTMLElement>(".studio-toolbar");
  if (!toolbar) throw new Error("Menu Studio toolbar is not rendered");
  fireEvent.click(
    within(toolbar).getByLabelText("Save draft", { selector: "button" }),
  );
  return within(screen.getByRole("dialog", { name: "Save menu draft" }));
}

/** Reads the working draft title, leaving the dialog closed. Save draft is
 * disabled only for an unchanged menu with no title, so that reads as "". */
export function draftTitle(): string {
  const toolbar = document.querySelector<HTMLElement>(".studio-toolbar");
  const button = toolbar
    ? within(toolbar).getByLabelText("Save draft", { selector: "button" })
    : null;
  if (button instanceof HTMLButtonElement && button.disabled) return "";
  const dialog = openSaveDraft();
  const value = (dialog.getByLabelText("Draft name") as HTMLInputElement).value;
  fireEvent.click(dialog.getByLabelText("Cancel", { selector: "button" }));
  return value;
}

/** Names the working draft without saving it. */
export function setDraftTitle(value: string) {
  const dialog = openSaveDraft();
  fireEvent.change(dialog.getByLabelText("Draft name"), { target: { value } });
  fireEvent.click(dialog.getByLabelText("Cancel", { selector: "button" }));
}
