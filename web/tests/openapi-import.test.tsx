import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { canonicalJson, type ExperienceDocument } from "@servinexa/contracts";
import OpenApiImport from "../components/openapi-import";
import ApiRequestEditor from "../components/api-request-editor";
import { languagePreference, translate } from "../lib/locale";
import { render } from "./render";

const document: ExperienceDocument = {
  definition: canonicalJson({
    schema_version: "1.1",
    id: "legacy.import",
    name: "Legacy import",
    entry: "start",
    default_locale: "en",
    messages: { start: "Choose", end: "Done" },
    nodes: {
      start: {
        type: "menu",
        message: "start",
        choices: [{ id: "finish", label: "Finish", target: "end" }],
      },
      end: { type: "end", message: "end" },
    },
  }),
  capabilities: "[]",
  canvas: { positions: {}, names: {} },
};
const specification = canonicalJson({
  openapi: "3.0.3",
  info: { title: "Array response", version: "1.0.0" },
  servers: [{ url: "https://provider.test" }],
  paths: {
    "/items": {
      get: {
        operationId: "new_api",
        responses: {
          "200": {
            description: "Bounded items",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: {
                      type: "array",
                      maxItems: 30,
                      items: { type: "string", maxLength: 120 },
                    },
                  },
                  required: ["items"],
                  additionalProperties: false,
                },
              },
            },
          },
        },
      },
    },
  },
});
const messages = {
  en: "Convert this flow to schema 1.2 explicitly before importing array outputs.",
  fr: "Convertissez explicitement ce parcours au schéma 1.2 avant d’importer des sorties de type tableau.",
};

it.each(["en", "fr"] as const)(
  "localizes legacy-array rejection in the actual OpenAPI importer (%s)",
  async (language) => {
    window.localStorage.setItem(languagePreference, language);
    const onImport = vi.fn();
    render(<OpenApiImport document={document} editable onImport={onImport} />);
    const file = new File([], "array.json");
    Object.defineProperty(file, "text", {
      value: async () => specification,
    });
    fireEvent.change(
      screen.getByLabelText(translate("OpenAPI file", language)),
      { target: { files: [file] } },
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: translate("Import operation", language),
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      translate("OpenAPI import failed: {0}", language, {
        0: messages[language],
      }),
    );
    expect(onImport).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", {
        name: translate("Import operation", language),
      }),
    ).toBeEnabled();
  },
);

it.each(["en", "fr"] as const)(
  "localizes legacy-array rejection when saving an edited specification (%s)",
  async (language) => {
    window.localStorage.setItem(languagePreference, language);
    const onSave = vi.fn();
    render(
      <ApiRequestEditor
        document={document}
        editable
        onSave={onSave}
        onDirtyChange={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("tab", {
        name: translate("Specification", language),
      }),
    );
    fireEvent.change(
      screen.getByLabelText(translate("OpenAPI specification", language)),
      { target: { value: specification } },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: translate("Save request", language),
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      translate("Request configuration error: {0}", language, {
        0: messages[language],
      }),
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByLabelText(translate("OpenAPI specification", language)),
    ).toHaveValue(specification);
  },
);
