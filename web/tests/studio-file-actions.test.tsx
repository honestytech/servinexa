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
  Object.defineProperty(file, "text", {
    value: vi.fn(async () => source),
  });
  fireEvent.change(screen.getByLabelText(label), {
    target: { files: [file] },
  });
  return file;
}

describe("Studio file actions", () => {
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
