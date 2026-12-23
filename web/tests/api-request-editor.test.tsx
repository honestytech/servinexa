import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
  canonicalJson,
  parseJson,
  parseCapability,
  type ExperienceDocument,
} from "@servinexa/contracts";
import {
  compileOpenApi,
  importOpenApiOperation,
  readOpenApi,
} from "../lib/openapi";
import ApiRequestEditor from "../components/api-request-editor";
import { render } from "./render";
import { openApiEvidence } from "../../tests/fixtures/openapi";

const fixture = JSON.parse(
  readFileSync("../demos/api-directed-process.mock.json", "utf8"),
);
const document: ExperienceDocument = {
  definition: canonicalJson(fixture.experience),
  capabilities: canonicalJson(fixture.capabilities, false),
  canvas: { names: {}, positions: {} },
};
function imported() {
  const source = readOpenApi(
    openApiEvidence(fixture.capabilities[0], {
      base_url: "https://provider.test/v1",
      auth_type: "bearer",
    }).document,
  );
  const compiled = compileOpenApi(source, source.operations[0]!);
  return {
    ...compiled,
    document: importOpenApiOperation(
      document,
      compiled.capability,
      compiled.connection,
    ),
  };
}

it("creates a typed request without uploading a spec and saves headers/auth/body as public OpenAPI evidence", () => {
  const save = vi.fn(),
    dirty = vi.fn();
  render(
    <ApiRequestEditor
      document={document}
      editable
      onSave={save}
      onDirtyChange={dirty}
    />,
  );
  fireEvent.change(screen.getByLabelText("API action ID"), {
    target: { value: "submit_order" },
  });
  fireEvent.change(screen.getByLabelText("Request method"), {
    target: { value: "POST" },
  });
  fireEvent.change(screen.getByLabelText("Request endpoint"), {
    target: { value: "https://provider.test/orders/{order_id}" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  fireEvent.change(screen.getByLabelText("Field name 1"), {
    target: { value: "order_id" },
  });
  fireEvent.change(screen.getByLabelText("Parameter location 1"), {
    target: { value: "path" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Authorization" }));
  fireEvent.change(screen.getByLabelText("Authorization type"), {
    target: { value: "api_key" },
  });
  fireEvent.change(screen.getByLabelText("API key header"), {
    target: { value: "X-Auth" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Headers" }));
  fireEvent.click(screen.getByRole("button", { name: "Add header" }));
  fireEvent.change(screen.getByLabelText("Header name 1"), {
    target: { value: "X-Client" },
  });
  fireEvent.change(screen.getByLabelText("Header value 1"), {
    target: { value: "studio" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Body" }));
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  fireEvent.change(screen.getByLabelText("Raw JSON body"), {
    target: { value: '{"customer":"sample"}' },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Response" }));
  fireEvent.click(screen.getByRole("button", { name: "Add field" }));
  fireEvent.change(screen.getByLabelText("Field name 1"), {
    target: { value: "status" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  expect(save).toHaveBeenCalledOnce();
  const saved = save.mock.calls[0]![0] as ExperienceDocument;
  const evidence = saved.api_imports!["submit_order:1.0"]!;
  const source = readOpenApi(evidence.document);
  const compiled = compileOpenApi(
    source,
    source.operations.find((item) => item.key === evidence.operation)!,
  );
  expect(compiled.connection).toMatchObject({
    baseUrl: "https://provider.test",
    auth: "api_key",
    header: "X-Auth",
    headers: { "X-Client": "studio" },
    locations: { order_id: "path", customer: "body" },
  });
  expect(compiled.capability.inputs.required).toEqual(["order_id", "customer"]);
  expect(compiled.capability.outputs.properties).toHaveProperty("status");
  expect(dirty).toHaveBeenLastCalledWith(false);
});

it("edits JSON specification and retains nodes while replacing the request contract", () => {
  const initial = imported(),
    save = vi.fn();
  render(
    <ApiRequestEditor
      document={initial.document}
      capability={initial.capability}
      editable
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Specification" }));
  expect(
    screen.getByRole("textbox", { name: "Request endpoint" }),
  ).toBeDisabled();
  const spec = readOpenApi(initial.connection.openapi.document).specification;
  fireEvent.change(screen.getByLabelText("OpenAPI specification"), {
    target: {
      value: canonicalJson({
        ...spec,
        info: { title: "Updated API", version: "2.0.0" },
      }),
    },
  });

  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  expect(save).toHaveBeenCalledOnce();
  const saved = save.mock.calls[0]![0] as ExperienceDocument;
  expect(parseJson(saved.definition)).toMatchObject({
    nodes: (parseJson(initial.document.definition) as { nodes: unknown }).nodes,
  });
  expect(saved.api_imports).toHaveProperty([`${initial.capability.id}:2.0`]);
});

it("persists raw JSON as a public example and derives typed body inputs without flow defaults", () => {
  const save = vi.fn();
  render(
    <ApiRequestEditor
      document={document}
      editable
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Request method"), {
    target: { value: "POST" },
  });
  fireEvent.change(screen.getByLabelText("Request endpoint"), {
    target: { value: "https://provider.test/record" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Body" }));
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  fireEvent.change(screen.getByLabelText("Raw JSON body"), {
    target: {
      value: '{"amount":1.25,"count":2,"active":true,"reference":"abc"}',
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  expect(
    save,
    screen.queryByRole("alert")?.textContent ?? "",
  ).toHaveBeenCalledOnce();
  const saved = save.mock.calls[0]![0] as ExperienceDocument;
  const evidence = saved.api_imports!["new_api:1.0"]!;
  const spec = JSON.parse(evidence.document);
  const content =
    spec.paths["/record"].post.requestBody.content["application/json"];
  expect(content.example).toEqual({
    amount: 1.25,
    count: 2,
    active: true,
    reference: "abc",
  });
  expect(content.schema.properties).toMatchObject({
    amount: { type: "number" },
    count: { type: "integer" },
    active: { type: "boolean" },
    reference: { type: "string" },
  });
  const variables = (
    parseJson(saved.definition) as { variables: Record<string, unknown> }
  ).variables;
  expect(variables.count).not.toHaveProperty("default");
});

it("beautifies raw JSON without losing large integers or punctuation in strings and retains edits across body modes", () => {
  render(
    <ApiRequestEditor
      document={document}
      editable
      onSave={() => {}}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Body" }));
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  const body = screen.getByRole("textbox", { name: "Raw JSON body" });
  fireEvent.change(body, {
    target: {
      value: '{"count":9007199254740993,"text":"a,b:{\\"x\\"}","amount":1.25}',
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));
  expect(body).toHaveValue(
    '{\n  "amount": 1.25,\n  "count": 9007199254740993,\n  "text": "a,b:{\\"x\\"}"\n}',
  );
  fireEvent.click(screen.getByRole("radio", { name: "None" }));
  expect(screen.queryByRole("textbox", { name: "Raw JSON body" })).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  expect(screen.getByRole("textbox", { name: "Raw JSON body" })).toHaveValue(
    (body as HTMLTextAreaElement).value,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Raw JSON body" }), {
    target: { value: "{bad" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Raw JSON body" })).toHaveValue(
    "{bad",
  );
});

it("saves XML request media and root while retaining independent JSON and XML drafts", () => {
  const save = vi.fn();
  render(
    <ApiRequestEditor
      document={document}
      editable
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Request method"), {
    target: { value: "POST" },
  });
  fireEvent.change(screen.getByLabelText("Request endpoint"), {
    target: { value: "https://provider.test/xml" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Body" }));
  fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
  fireEvent.change(screen.getByLabelText("Raw JSON body"), {
    target: { value: '{"reference":"json-draft"}' },
  });
  fireEvent.change(screen.getByLabelText("Raw body language"), {
    target: { value: "xml" },
  });
  fireEvent.change(screen.getByLabelText("Raw XML body"), {
    target: { value: "<order><reference>a &amp; b</reference></order>" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Format XML" }));
  expect(screen.getByLabelText("Raw XML body")).toHaveValue(
    "<order>\n  <reference>a &amp; b</reference>\n</order>",
  );
  fireEvent.change(screen.getByLabelText("Raw body language"), {
    target: { value: "json" },
  });
  expect(screen.getByLabelText("Raw JSON body")).toHaveValue(
    '{"reference":"json-draft"}',
  );
  fireEvent.change(screen.getByLabelText("Raw body language"), {
    target: { value: "xml" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  expect(
    save,
    screen.queryByRole("alert")?.textContent ?? "",
  ).toHaveBeenCalledOnce();
  const saved = save.mock.calls[0]![0] as ExperienceDocument;
  const evidence = saved.api_imports!["new_api:1.0"]!;
  const source = readOpenApi(evidence.document);
  const compiled = compileOpenApi(source, source.operations[0]!);
  expect(compiled.connection.xmlRoot).toBe("order");
  expect(compiled.connection.locations).toEqual({ reference: "body" });
  expect(
    JSON.parse(evidence.document).paths["/xml"].post.requestBody.content[
      "application/xml"
    ].example,
  ).toBe("<order><reference>a &amp; b</reference></order>");
});

it.each([
  ["json", "{}", 1, "{\n  \n}", 4],
  ["json", '{\n  "reference": "a",', 21, '{\n  "reference": "a",\n  ', 24],
  ["xml", "<request></request>", 9, "<request>\n  \n</request>", 12],
] as const)(
  "indents %s payloads on Enter and places the caret on the editing line",
  async (language, text, cursor, expected, nextCursor) => {
    render(
      <ApiRequestEditor
        document={document}
        editable
        onSave={() => {}}
        onDirtyChange={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Body" }));
    fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
    fireEvent.change(screen.getByLabelText("Raw body language"), {
      target: { value: language },
    });
    const body = screen.getByLabelText(
      language === "xml" ? "Raw XML body" : "Raw JSON body",
    ) as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: text } });
    body.setSelectionRange(cursor, cursor);
    fireEvent.keyDown(body, { key: "Enter" });
    expect(body).toHaveValue(expected);
    await waitFor(() => expect(body.selectionStart).toBe(nextCursor));
  },
);

it.each([
  ["bearer", "Token"],
  ["basic", "Password"],
  ["api_key", "API key value"],
])(
  "shows %s authorization values but never includes credentials in saved or downloaded specifications",
  (auth, label) => {
    const save = vi.fn();
    render(
      <ApiRequestEditor
        document={document}
        editable
        onSave={save}
        onDirtyChange={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Request endpoint"), {
      target: { value: "https://provider.test/auth" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Authorization" }));
    fireEvent.change(screen.getByLabelText("Authorization type"), {
      target: { value: auth },
    });
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: "synthetic-private-credential" },
    });
    if (auth === "basic")
      fireEvent.change(screen.getByLabelText("Username"), {
        target: { value: "synthetic-private-username" },
      });
    fireEvent.click(screen.getByRole("button", { name: "Save request" }));
    expect(save).toHaveBeenCalledOnce();
    expect(canonicalJson(save.mock.calls[0]![0])).not.toContain(
      "synthetic-private",
    );
    expect(screen.getByLabelText(label)).toHaveValue(
      "synthetic-private-credential",
    );
    fireEvent.change(screen.getByLabelText("Request endpoint"), {
      target: { value: "https://another.test/auth" },
    });
    expect(screen.getByLabelText(label)).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Authorization type"), {
      target: { value: "none" },
    });
    fireEvent.change(screen.getByLabelText("Authorization type"), {
      target: { value: auth },
    });
    expect(screen.getByLabelText(label)).toHaveValue("");
  },
);

it.each([
  "{bad",
  '{"customer":{"id":1}}',
  '{"customer":[]}',
  '{"customer":null}',
])(
  "rejects invalid or unsupported raw body %s without changing the flow",
  (raw) => {
    const save = vi.fn();
    render(
      <ApiRequestEditor
        document={document}
        editable
        onSave={save}
        onDirtyChange={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Request method"), {
      target: { value: "POST" },
    });
    fireEvent.change(screen.getByLabelText("Request endpoint"), {
      target: { value: "https://provider.test/record" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Body" }));
    fireEvent.click(screen.getByRole("radio", { name: "Raw" }));
    fireEvent.change(screen.getByLabelText("Raw JSON body"), {
      target: { value: raw },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save request" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Request configuration error",
    );
    expect(save).not.toHaveBeenCalled();
  },
);

it("downloads the current public specification without saving or including credential values", async () => {
  const initial = imported(),
    save = vi.fn();
  let blob: Blob | undefined;
  const create = vi
    .spyOn(URL, "createObjectURL")
    .mockImplementation((value) => {
      blob = value as Blob;
      return "blob:public-spec";
    });
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  render(
    <ApiRequestEditor
      document={initial.document}
      capability={initial.capability}
      editable={false}
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Download specification" }),
  );
  expect(create).toHaveBeenCalledOnce();
  expect(blob!.type).toBe("application/json");
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob!);
  });
  expect(JSON.parse(text)).toEqual(
    initial.document.api_imports
      ? JSON.parse(initial.connection.openapi.document)
      : {},
  );
  expect(click.mock.instances[0]).toHaveProperty(
    "download",
    `${initial.capability.id}.openapi.json`,
  );
  expect(save).not.toHaveBeenCalled();
  create.mockRestore();
  revoke.mockRestore();
  click.mockRestore();
});

it("preserves sibling operations, shared auth and inherited fields when editing a request", () => {
  const initial = imported(),
    save = vi.fn();
  const spec = JSON.parse(initial.connection.openapi.document);
  const selected = readOpenApi(initial.connection.openapi.document)
    .operations[0]!;
  const path = spec.paths[selected.path];
  const operation = path[selected.method.toLowerCase()];
  path.parameters = operation.parameters;
  delete operation.parameters;
  path.post = { ...operation, operationId: "sibling_request" };
  const source = readOpenApi(canonicalJson(spec));
  const compiled = compileOpenApi(
    source,
    source.operations.find((item) => item.method === selected.method)!,
  );
  const beforeSibling = compileOpenApi(
    source,
    source.operations.find((item) => item.method === "POST")!,
  );
  const current = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  render(
    <ApiRequestEditor
      document={current}
      capability={compiled.capability}
      editable
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Authorization" }));
  fireEvent.change(screen.getByLabelText("Authorization type"), {
    target: { value: "basic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  const saved = save.mock.calls[0]![0] as ExperienceDocument;
  const evidence = saved.api_imports![compiled.connection.capabilityKey]!;
  const after = readOpenApi(evidence.document);
  const sibling = compileOpenApi(
    after,
    after.operations.find((item) => item.method === "POST")!,
  );
  expect(sibling.capability).toEqual(beforeSibling.capability);
  expect(sibling.connection.auth).toBe(beforeSibling.connection.auth);
  expect(sibling.connection.locations).toEqual(
    beforeSibling.connection.locations,
  );
});

it("rejects authorization headers in public spec editing without changing the flow", () => {
  const initial = imported(),
    save = vi.fn();
  render(
    <ApiRequestEditor
      document={initial.document}
      capability={initial.capability}
      editable
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Headers" }));
  fireEvent.click(screen.getByRole("button", { name: "Add header" }));
  fireEvent.change(screen.getByLabelText("Header name 1"), {
    target: { value: "Authorization" },
  });
  fireEvent.change(screen.getByLabelText("Header value 1"), {
    target: { value: "Bearer not-a-public-header" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Configure authorization separately",
  );
  expect(save).not.toHaveBeenCalled();
});

it("changes request revision for header-only edits so old immutable connections cannot be reused", () => {
  const initial = imported(),
    save = vi.fn();
  const pinned = {
    ...initial.document,
    api_connections: { [initial.connection.capabilityKey]: "a".repeat(32) },
  };
  render(
    <ApiRequestEditor
      document={pinned}
      capability={initial.capability}
      editable
      onSave={save}
      onDirtyChange={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Headers" }));
  fireEvent.click(screen.getByRole("button", { name: "Add header" }));
  fireEvent.change(screen.getByLabelText("Header name 1"), {
    target: { value: "X-Client" },
  });
  fireEvent.change(screen.getByLabelText("Header value 1"), {
    target: { value: "studio" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  const saved = save.mock.calls[0]![0] as ExperienceDocument;
  const cap = (parseJson(saved.capabilities) as unknown[])
    .map(parseCapability)
    .find((item) => item.id === initial.capability.id)!;
  expect(cap.execution).not.toEqual(initial.capability.execution);
  expect(saved.api_connections).toEqual({});
});
