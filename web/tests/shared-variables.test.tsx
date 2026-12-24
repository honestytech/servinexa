import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import {
  canonicalJson,
  parseExperience,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import ExperienceInspector from "../components/experience-inspector";
import SharedVariables from "../components/shared-variables";
import FlowSettings from "../components/flow-settings";
import ApiIntegrations from "../components/api-integrations";
import {
  addCanvasStep,
  canvasDefinition,
  editCanvas,
} from "../lib/canvas-editing";
import type { ControlClient } from "@servinexa/api-client";
import { reuseTemplateNodes } from "../lib/canonical-menu";
import { render } from "./render";

const original: ExperienceDocument = JSON.parse(
  readFileSync("../demos/job-alert-4308.studio.json", "utf8"),
);
const fixture = JSON.parse(
  readFileSync("../demos/job-alert-shared.mock.json", "utf8"),
);
const shared: ExperienceDocument = {
  definition: canonicalJson(parseExperience(fixture.experience)),
  capabilities: "[]",
  canvas: { positions: {}, names: {} },
};

it("keeps modern flow settings global, separates navigation from searchable variables, and supports keyboard sections", () => {
  let latest = shared;
  function Workspace() {
    const [document, setDocument] = useState(shared);
    return (
      <FlowSettings
        document={document}
        editable
        onValidity={() => {}}
        onChange={(value) => {
          latest = value;
          setDocument(value);
        }}
      />
    );
  }
  render(<Workspace />);
  expect(screen.queryByRole("tab", { name: "Node" })).not.toBeInTheDocument();
  expect(
    screen.queryByRole("tab", { name: "Integrations" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByLabelText("OpenAPI file")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("API base URL")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Selected step")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Flow name"), {
    target: { value: "Shared JobAlert" },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: "0 · Return to the previous screen" }),
  );
  expect(parseExperience(parseJson(latest.definition))).toMatchObject({
    name: "Shared JobAlert",
    navigation: { history_return: false },
  });
  fireEvent.keyDown(screen.getByRole("tab", { name: "General" }), {
    key: "ArrowRight",
  });
  expect(screen.getByRole("tab", { name: "Variables" })).toHaveFocus();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Search variables"), {
    target: { value: "CURRENCY" },
  });
  expect(screen.getByLabelText("Default value for currency")).toBeVisible();
  expect(
    screen.queryByLabelText("Default value for domain"),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Default value for currency"), {
    target: { value: "USD" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Apply variable currency" }),
  );
  expect(
    parseExperience(parseJson(latest.definition)).variables.currency!.default,
  ).toBe("USD");
  expect(
    parseExperience(parseJson(shared.definition)).variables.currency!.default,
  ).toBe("CDF");
  fireEvent.change(screen.getByLabelText("Search variables"), {
    target: { value: "not_found" },
  });
  expect(screen.getByText("No matching variables.")).toBeVisible();
});

it("shows existing managed demo actions without rewriting flows or enabling manual HTTP conversion", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const initial: ExperienceDocument = {
    definition: canonicalJson(parseExperience(source.experience)),
    capabilities: canonicalJson(source.capabilities, false),
    canvas: { positions: {}, names: {} },
  };
  const onChange = vi.fn(),
    request = vi.fn(),
    sandboxHttpPolicy = vi.fn();
  const client = {
    managedConnection: vi.fn(async () => ({
      configuration: null,
      active_configuration: null,
      credentials: { secret: false, username: false },
      editable: false,
      revision: 0,
      history: [],
    })),
    templates: vi.fn(async () => ({ items: [] })),
    request,
    sandboxHttpPolicy,
  } as unknown as ControlClient;
  render(
    <ApiIntegrations
      document={initial}
      editable
      onChange={onChange}
      client={client}
      appId="owned-app"
      environment="sandbox"
      active
    />,
  );
  expect(screen.getByRole("radiogroup", { name: "API action" })).toBeVisible();
  expect(screen.queryByText("No endpoints yet.")).not.toBeInTheDocument();
  expect(
    await screen.findByText(/Binding status is not verified here/),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Update API specification" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Built-in action")).not.toBeInTheDocument();
  expect(screen.queryByText("Mock response")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Capabilities JSON")).not.toBeInTheDocument();
  expect(screen.queryByText("Import requirements")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Add capability" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Enable manual API setup" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Connection")).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalled();
  expect(sandboxHttpPolicy).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps mock settings usable while a canvas draft has disconnected steps", async () => {
  const api = JSON.parse(
    readFileSync("../demos/api-directed-process.mock.json", "utf8"),
  );
  api.capabilities.push(
    JSON.parse(readFileSync("../demos/service-request.mock.json", "utf8"))
      .capabilities[0],
  );
  const document = addCanvasStep(
    {
      definition: canonicalJson(parseExperience(api.experience)),
      capabilities: canonicalJson(api.capabilities, false),
      canvas: { positions: {}, names: {} },
    },
    "menu",
    { x: 1, y: 1 },
    "Work in progress",
  ).document;
  const templates = vi.fn().mockResolvedValue({ items: [] });
  render(
    <ApiIntegrations
      document={document}
      editable
      onChange={() => {}}
      client={
        {
          templates,
          request: vi.fn(async () => ({
            environment: "production",
            items: [],
          })),
          sandboxHttpPolicy: vi.fn(async () => ({
            enabled: false,
            origins: [],
            egress: [],
          })),
        } as unknown as ControlClient
      }
      appId="test-app"
      active
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  expect(
    screen.getByRole("button", { name: "Save mock response" }),
  ).toBeVisible();
  await waitFor(() => expect(templates).toHaveBeenCalledOnce());
  expect(
    within(screen.getByRole("radiogroup", { name: "API action" })).getAllByRole(
      "radio",
    ),
  ).toHaveLength(2);
  expect(
    screen.queryByLabelText("Mock output demo.submit: reference"),
  ).not.toBeInTheDocument();
  fireEvent.change(
    screen.getByLabelText("Mock output demo.process-decision: message"),
    { target: { value: "DRAFT-001" } },
  );
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  expect(
    screen.getByLabelText("Mock output demo.process-decision: message"),
  ).toHaveValue("DRAFT-001");
  expect(() => parseExperience(parseJson(document.definition))).toThrow();
});

it("keeps variables in Settings, not the Node tab, and edits only the draft", () => {
  let latest = shared;
  function Workspace() {
    const [document, setDocument] = useState(shared);
    return (
      <ExperienceInspector
        document={document}
        selected="welcome"
        editable
        onSelect={() => {}}
        onValidity={() => {}}
        onChange={(value) => {
          latest = value;
          setDocument(value);
        }}
      />
    );
  }
  render(<Workspace />);
  expect(
    within(screen.getByRole("combobox", { name: "Selected step" }))
      .getAllByRole("option")
      .map((option) => (option as HTMLOptionElement).value),
  ).toEqual([
    "currency",
    "welcome",
    "domain",
    "validity",
    "payment",
    "goodbye",
  ]);
  expect(
    screen.queryByRole("region", { name: "Shared variables" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Shared settings" }));
  const settings = screen.getByRole("tabpanel", { name: "Shared settings" });
  expect(
    within(settings).getByRole("region", { name: "Shared variables" }),
  ).toBeVisible();
  fireEvent.change(
    within(settings).getByLabelText("Default value for currency"),
    { target: { value: "USD" } },
  );
  fireEvent.click(
    within(settings).getByRole("button", { name: "Apply variable currency" }),
  );
  expect(
    parseExperience(parseJson(latest.definition)).variables.currency!.default,
  ).toBe("USD");
  fireEvent.click(
    within(settings).getByRole("checkbox", {
      name: "0 · Return to the previous screen",
    }),
  );
  expect(parseExperience(parseJson(latest.definition)).navigation).toEqual({
    history_return: false,
    main_menu_return: true,
    goodbye_enabled: true,
    goodbye_target: "goodbye",
  });
  fireEvent.click(
    within(settings).getByRole("button", { name: "Remove variable currency" }),
  );
  expect(screen.getByRole("alert")).toBeVisible();
  expect(
    parseExperience(parseJson(latest.definition)).variables.currency,
  ).toBeDefined();
});

it("configures navigation per step and restores shared defaults", () => {
  let latest = shared;
  function Workspace() {
    const [document, setDocument] = useState(shared);
    return (
      <ExperienceInspector
        document={document}
        selected="welcome"
        editable
        onSelect={() => {}}
        onValidity={() => {}}
        onChange={(value) => {
          latest = value;
          setDocument(value);
        }}
      />
    );
  }
  render(<Workspace />);
  const navigation = within(
    screen.getByRole("region", { name: "Navigation for this step" }),
  );
  for (const name of [
    "0 · Return to the previous screen",
    "00 · Return to the main menu",
    "99 · Goodbye",
  ])
    fireEvent.click(navigation.getByRole("checkbox", { name }));
  expect(
    parseExperience(parseJson(latest.definition)).nodes.welcome,
  ).toMatchObject({
    navigation: {
      history_return: false,
      main_menu_return: false,
      goodbye: false,
    },
  });
  fireEvent.click(
    navigation.getByRole("button", { name: "Use shared navigation settings" }),
  );
  expect(
    parseExperience(parseJson(latest.definition)).nodes.welcome,
  ).not.toHaveProperty("navigation");
});

it("adds typed variables and enables built-in navigation on activation", () => {
  let latest = original;
  function Workspace() {
    const [document, setDocument] = useState(original);
    return (
      <SharedVariables
        document={document}
        editable
        onChange={(value) => {
          latest = value;
          setDocument(value);
        }}
      />
    );
  }
  render(<Workspace />);
  fireEvent.change(screen.getByLabelText("Variable name"), {
    target: { value: "company" },
  });
  fireEvent.change(screen.getByLabelText("Initial value"), {
    target: { value: "JobAlert" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
  const definition = parseExperience(parseJson(latest.definition));
  expect(definition).toMatchObject({
    schema_version: "1.2",
    navigation: { history_return: true, main_menu_return: true },
  });
  expect(definition.variables.company!.default).toBe("JobAlert");
  fireEvent.click(
    screen.getByRole("button", { name: "Remove variable company" }),
  );
  expect(
    parseExperience(parseJson(latest.definition)).variables.company,
  ).toBeUndefined();
});

it("keeps variable and navigation controls read-only for viewers", () => {
  const onChange = vi.fn();
  render(
    <SharedVariables document={shared} editable={false} onChange={onChange} />,
  );
  expect(screen.getByLabelText("Default value for currency")).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: "00 · Return to the main menu" }),
  ).toBeDisabled();
  expect(onChange).not.toHaveBeenCalled();
});

it("converts JobAlert 4308 in place without changing its identity or saved source", () => {
  const converted = reuseTemplateNodes(original, original, shared)!;
  const before = parseExperience(parseJson(original.definition));
  const after = parseExperience(parseJson(converted.definition));
  expect(after.id).toBe(before.id);
  expect(after.name).toBe(before.name);
  expect(Object.keys(after.nodes).sort()).toEqual(
    ["currency", "welcome", "domain", "validity", "payment", "goodbye"].sort(),
  );
  expect(before.nodes.validity_cdf).toBeDefined();
  expect(before.nodes.validity_usd).toBeDefined();
  const activated = {
    ...before,
    schema_version: "1.2" as const,
    navigation: { history_return: false, main_menu_return: true },
  };
  const upgraded = reuseTemplateNodes(
    { ...original, definition: canonicalJson(activated) },
    original,
    shared,
  )!;
  expect(
    parseExperience(parseJson(upgraded.definition)).navigation,
  ).toMatchObject({
    history_return: false,
    main_menu_return: true,
    goodbye_target: "goodbye",
  });
  const modified = parseExperience(parseJson(original.definition));
  modified.messages[Object.keys(modified.messages)[0]!] +=
    " Custom customer content.";
  expect(
    reuseTemplateNodes(
      { ...original, definition: canonicalJson(modified) },
      original,
      shared,
    ),
  ).toBeNull();
});

it("edits a choice to copy a shared price variable without duplicating currency nodes", () => {
  let latest = shared;
  function Workspace() {
    const [document, setDocument] = useState(shared);
    return (
      <ExperienceInspector
        document={document}
        selected="validity"
        editable
        onSelect={() => {}}
        onValidity={() => {}}
        onChange={(value) => {
          latest = value;
          setDocument(value);
        }}
      />
    );
  }
  render(<Workspace />);
  const summary = screen.getAllByText("Set variables on selection")[0]!;
  fireEvent.click(summary);
  const editor = within(summary.closest("details")!);
  fireEvent.change(editor.getByRole("combobox", { name: "Variable" }), {
    target: { value: "amount" },
  });
  fireEvent.change(editor.getByLabelText("Copy from shared variable"), {
    target: { value: "monthly_price" },
  });
  fireEvent.click(
    editor.getByRole("button", { name: "Copy variable on selection" }),
  );
  const node = parseExperience(parseJson(latest.definition)).nodes.validity!;
  expect(node.type === "menu" && node.choices[0]!.assign_from).toEqual({
    amount: "monthly_price",
  });
});

it("configures generic API-result routes in the node inspector without publishing", () => {
  const fixture = JSON.parse(
    readFileSync("../demos/api-directed-process.mock.json", "utf8"),
  );
  const initial: ExperienceDocument = {
    definition: canonicalJson(parseExperience(fixture.experience)),
    capabilities: canonicalJson(fixture.capabilities),
    canvas: { positions: {}, names: {} },
  };
  let latest = initial;
  function Workspace() {
    const [document, setDocument] = useState(initial);
    return (
      <ExperienceInspector
        document={document}
        selected="decide"
        editable
        onSelect={() => {}}
        onValidity={() => {}}
        onChange={(value) => {
          latest = value;
          setDocument(value);
        }}
      />
    );
  }
  render(<Workspace />);
  expect(screen.getByLabelText("Routing output")).toHaveValue("next_node");
  fireEvent.change(screen.getByLabelText("Next step for accepted"), {
    target: { value: "review" },
  });
  fireEvent.change(screen.getByLabelText("Next step for review"), {
    target: { value: "accepted" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply routing" }));
  const action = parseExperience(parseJson(latest.definition)).nodes.decide!;
  expect(action.type === "action" && action.routing).toEqual({
    output: "next_node",
    targets: { accepted: "review", review: "accepted" },
  });
});

it.each(["assignment", "copy", "navigation", "routing"] as const)(
  "preserves schema 1.3 and shared navigation when the inspector edits %s",
  (operation) => {
    const api = JSON.parse(
      readFileSync("../demos/api-directed-process.mock.json", "utf8"),
    );
    const source: ExperienceDocument =
      operation === "routing"
        ? {
            definition: canonicalJson(parseExperience(api.experience)),
            capabilities: canonicalJson(api.capabilities),
            canvas: { positions: {}, names: {} },
          }
        : shared;
    const initial = editCanvas(source, (definition) => {
      definition.schema_version = "1.3";
      definition.navigation.history_return = false;
      definition.variables.items = {
        type: "array",
        items: { type: "string", maxLength: 40 },
        max_items: 3,
        sensitivity: "public",
        persistence: "conversation",
      };
    });
    const change = vi.fn();
    render(
      <ExperienceInspector
        document={initial}
        selected={operation === "routing" ? "decide" : "validity"}
        editable
        onSelect={() => {}}
        onValidity={() => {}}
        onChange={change}
      />,
    );
    if (operation === "routing") {
      fireEvent.click(screen.getByRole("button", { name: "Apply routing" }));
    } else if (operation === "navigation") {
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: "0 · Return to the previous screen",
        }),
      );
    } else {
      const summary = screen.getAllByText("Set variables on selection")[0]!;
      fireEvent.click(summary);
      const editor = within(summary.closest("details")!);
      fireEvent.change(editor.getByRole("combobox", { name: "Variable" }), {
        target: { value: "amount" },
      });
      if (operation === "copy") {
        fireEvent.change(editor.getByLabelText("Copy from shared variable"), {
          target: { value: "monthly_price" },
        });
        fireEvent.click(
          editor.getByRole("button", { name: "Copy variable on selection" }),
        );
      } else {
        fireEvent.change(editor.getByLabelText("Value"), {
          target: { value: "10" },
        });
        fireEvent.click(editor.getByRole("button", { name: "Set variable" }));
      }
    }
    expect(change).toHaveBeenCalledOnce();
    const changed = canvasDefinition(change.mock.calls[0]![0]);
    expect(changed.schema_version).toBe("1.3");
    expect(changed.navigation).toEqual(canvasDefinition(initial).navigation);
    expect(changed.variables.items).toEqual(
      canvasDefinition(initial).variables.items,
    );
  },
);
