import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { importLegacyMenu } from "@servinexa/contracts";
import StudioFileActions from "../components/studio-file-actions";
import { writeStudioFile } from "../lib/studio-file";
import { fixtureMenu } from "./fixtures";
import { render } from "./render";

const menu = fixtureMenu();
menu.invalid_choice_text = "";
const document = importLegacyMenu(menu, "experience-import-fixture", "en");

function setup(
  overrides: Partial<Parameters<typeof StudioFileActions>[0]> = {},
) {
  const props = {
    editable: true,
    disabled: false,
    exportDisabled: false,
    hasUnsavedChanges: false,
    error: "",
    onClearError: vi.fn(),
    onImport: vi.fn(async () => true),
    onExport: vi.fn(),
    ...overrides,
  };
  const view = render(<StudioFileActions {...props} />);
  return { ...view, props };
}
function upload(
  source = writeStudioFile(document),
  name = "menu.studio.json",
  label = "Studio file",
) {
  const file = new File([source], name, { type: "application/json" });
  Object.defineProperty(file, "arrayBuffer", {
    value: vi.fn(async () => new TextEncoder().encode(source).buffer),
  });
  fireEvent.change(screen.getByLabelText(label), {
    target: { files: [file] },
  });
  return file;
}

describe("Studio file actions", () => {
  it("keeps cancelling file drags while an import is pending, refusing the drop", async () => {
    const { props, rerender } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
    // The parent marks the actions disabled while its import is pending.
    rerender(<StudioFileActions {...props} disabled />);
    const zone = window.document.querySelector(".studio-drop-zone")!;
    const dropped = new File(
      [writeStudioFile(document)],
      "dropped.studio.json",
      {
        type: "application/json",
      },
    );
    const dataTransfer = {
      types: ["Files"],
      dropEffect: "copy",
      files: [dropped],
    };
    const input = screen.getByLabelText("Studio file") as HTMLInputElement;
    const change = vi.fn();
    input.addEventListener("change", change);
    // Read dropEffect after React's root listener has handled the event.
    let effect = "";
    const read = (event: Event) => {
      effect = (event as DragEvent).dataTransfer!.dropEffect;
    };
    window.document.addEventListener("dragover", read);
    // false means preventDefault ran, so the browser will not open the file.
    expect(fireEvent.dragOver(zone, { dataTransfer })).toBe(false);
    window.document.removeEventListener("dragover", read);
    expect(effect).toBe("none");
    expect(zone).not.toHaveClass("dragging");
    // jsdom has no DataTransfer; staging a dropped file constructs one, so a
    // spy proves the busy drop never reaches the file input.
    const staged = vi.fn();
    vi.stubGlobal(
      "DataTransfer",
      class {
        items = { add: staged };
        files = [];
      },
    );
    try {
      expect(fireEvent.drop(zone, { dataTransfer })).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(staged).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(input.files?.length ?? 0).toBe(0);
    expect(screen.queryByText("dropped.studio.json")).toBeNull();
    expect(props.onImport).not.toHaveBeenCalled();
  });

  it("rejects malformed UTF-8 rather than replacing authored text", async () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
    const source = writeStudioFile(document);
    const bytes = new TextEncoder().encode(source);
    const offset = new TextEncoder().encode(
      source.slice(0, source.indexOf(menu.name)),
    ).length;
    bytes[offset] = 0xff;
    const file = new File([], "malformed.studio.json");
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => bytes.buffer,
    });
    fireEvent.change(screen.getByLabelText("Studio file"), {
      target: { files: [file] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a valid .studio.json experience document.",
    );
    expect(props.onImport).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Validate and save draft" }),
    ).toBeDisabled();
  });

  it("preserves the full Unicode flow name as the default draft title", async () => {
    const { props } = setup();
    const definition = JSON.parse(document.definition);
    definition.name = "😀".repeat(119) + "A";
    const unicode = { ...document, definition: JSON.stringify(definition) };
    fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
    upload(writeStudioFile(unicode));
    const save = screen.getByRole("button", {
      name: "Validate and save draft",
    });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByLabelText("Draft title")).toHaveValue(definition.name);
    fireEvent.click(save);
    await waitFor(() =>
      expect(props.onImport).toHaveBeenCalledWith(unicode, definition.name),
    );
  });

  it("blocks replacement while API recovery is locked without blocking export", () => {
    setup({ importDisabled: true });
    expect(screen.getByRole("button", { name: "Import menu" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Export menu" })).toBeEnabled();
  });

  it("allows emoji-heavy title edits up to 200 Unicode code points", async () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
    upload();
    const save = screen.getByRole("button", {
      name: "Validate and save draft",
    });
    await waitFor(() => expect(save).toBeEnabled());
    const title = screen.getByLabelText("Draft title");
    fireEvent.change(title, {
      target: { value: "😀".repeat(120) + " edited" },
    });
    expect(title).toHaveValue("😀".repeat(120) + " edited");
    fireEvent.change(title, { target: { value: "😀".repeat(201) } });
    expect(title).toHaveValue("😀".repeat(200));
    fireEvent.click(save);
    await waitFor(() =>
      expect(props.onImport).toHaveBeenCalledWith(document, "😀".repeat(200)),
    );
  });

  it("requires explicit submission and unsaved-change consent before importing, and restores focus", async () => {
    const { props } = setup({ hasUnsavedChanges: true });
    const opener = screen.getByRole("button", { name: "Import menu" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Import menu" });
    upload();
    const save = within(dialog).getByRole("button", {
      name: "Validate and save draft",
    });
    await waitFor(() =>
      expect(within(dialog).getByLabelText("Draft title")).toHaveValue(
        menu.name,
      ),
    );
    expect(save).toBeDisabled();
    expect(props.onImport).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.change(within(dialog).getByLabelText("Draft title"), {
      target: { value: "  Imported working menu  " },
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(props.onImport).toHaveBeenCalledWith(
        document,
        "Imported working menu",
      ),
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
    expect(props.onExport).not.toHaveBeenCalled();
  });

  it("retains the chosen document and working copy when the server rejects an import", async () => {
    const onImport = vi.fn(async () => false);
    const { rerender, props } = setup({ onImport });
    fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
    upload();
    const save = screen.getByRole("button", {
      name: "Validate and save draft",
    });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce());
    rerender(
      <StudioFileActions
        {...props}
        error="The version changed. Reload before continuing."
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "Import menu" }),
    ).toHaveTextContent("The version changed. Reload before continuing.");
    expect(screen.getByLabelText("Draft title")).toHaveValue(menu.name);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The version changed. Reload before continuing.",
    );
    expect(save).toBeEnabled();
  });

  it.each([
    { source: "{}", name: "menu.json", message: "Choose a .studio.json file." },
    {
      source: "{}",
      name: "menu.studio.json",
      message: "Choose a valid .studio.json experience document.",
    },
    {
      source: " ".repeat(800_001),
      name: "large.studio.json",
      message: "The Studio file must be at most 800 KB.",
    },
  ])(
    "rejects invalid files without submitting them ($name)",
    async ({ source, name, message }) => {
      const { props } = setup();
      fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
      upload(source, name);
      expect(await screen.findByText(message)).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Validate and save draft" }),
      ).toBeDisabled();
      expect(props.onImport).not.toHaveBeenCalled();
    },
  );

  it("keeps export available to read-only authors while preventing imports", () => {
    const { props } = setup({ editable: false });
    expect(screen.getByRole("button", { name: "Import menu" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Export menu" }));
    expect(props.onExport).toHaveBeenCalledOnce();
    expect(props.onImport).not.toHaveBeenCalled();
  });

  it("localizes the dialog and validation without translating authored content", async () => {
    window.localStorage.setItem("servinexa-language", "fr");
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Importer un menu" }));
    const file = new File(["{}"], "wrong.json");
    fireEvent.change(screen.getByLabelText("Fichier Studio"), {
      target: { files: [file] },
    });
    expect(
      await screen.findByText("Choisissez un fichier .studio.json."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Valider et enregistrer le brouillon",
      }),
    ).toBeDisabled();
    upload(writeStudioFile(document), "authored.studio.json", "Fichier Studio");
    await waitFor(() =>
      expect(screen.getByRole("textbox")).toHaveValue(menu.name),
    );
    const definition = JSON.parse(document.definition);
    definition.schema_version = "99.0";
    upload(
      JSON.stringify({
        ...document,
        definition: JSON.stringify(definition),
      }),
      "future.studio.json",
      "Fichier Studio",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce fichier Studio utilise le schéma 99.0",
    );
  });
});
