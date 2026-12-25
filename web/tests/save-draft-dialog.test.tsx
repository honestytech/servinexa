import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SaveDraftDialog } from "../components/draft-lifecycle-dialogs";
import { render } from "./render";

function Harness() {
  const [title, setTitle] = useState("");
  return (
    <SaveDraftDialog
      title={title}
      onTitleChange={setTitle}
      busy={false}
      error=""
      onClose={vi.fn()}
      onConfirm={vi.fn()}
    />
  );
}

describe("Save menu draft dialog", () => {
  it("accepts draft names up to the API's 200 code points", () => {
    render(<Harness />);
    const name = screen.getByLabelText("Draft name");
    fireEvent.change(name, { target: { value: "a".repeat(150) } });
    expect(name).toHaveValue("a".repeat(150));
    fireEvent.change(name, { target: { value: "😀".repeat(201) } });
    expect(name).toHaveValue("😀".repeat(200));
  });
});
