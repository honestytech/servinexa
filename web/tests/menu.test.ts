import { describe, expect, it, vi } from "vitest";
import {
  canEdit,
  canPublish,
  compareMenus,
  generateId,
  hasAutomaticReturn,
  idleSimulation,
  integrationLabel,
  resourceLabels,
  resolveText,
  simulate,
  validateMenu,
  validId,
} from "../lib/menu";
import { fixtureMenu, integrationFixture, returnFixture } from "./fixtures";
import { buildMenuGraph, positionMenuNodes } from "../lib/menu-graph";
import {
  orderExperienceNodes,
  separateOverlappingNodes,
} from "../lib/canvas-layout";

describe("experience flow ordering", () => {
  it("hides unnamed starter identifiers without replacing customer-assigned names", () => {
    const id = `node_${"a".repeat(32)}`;
    expect(integrationLabel(id, id, "Step 1")).toBe("Step 1");
    expect(integrationLabel(id, undefined, "Step 1")).toBe("Step 1");
    expect(integrationLabel(id, "Choose currency", "Step 1")).toBe("Choose currency");
  });
  it("follows the entry and connections rather than serialized node keys", () => {
    expect(
      orderExperienceNodes({
        entry: "start",
        nodes: {
          finish: { type: "end", message: "done" },
          goodbye: { type: "end", message: "bye" },
          middle: {
            type: "menu",
            message: "middle",
            choices: [{ id: "1", label: "Finish", target: "finish" }],
          },
          start: {
            type: "menu",
            message: "start",
            choices: [{ id: "1", label: "Continue", target: "middle" }],
          },
        },
      }),
    ).toEqual([
      { id: "start", depth: 0 },
      { id: "middle", depth: 1 },
      { id: "finish", depth: 2 },
      { id: "goodbye", depth: 3 },
    ]);
  });
  it("preserves branch choice order, visits shared targets once and handles cycles and disabled paths", () => {
    expect(
      orderExperienceNodes({
        entry: "start",
        nodes: {
          disabled: { type: "end", message: "disabled" },
          end: { type: "end", message: "end" },
          left: {
            type: "menu",
            message: "left",
            choices: [
              { id: "1", label: "Return", target: "start" },
              { id: "2", label: "End", target: "end" },
            ],
          },
          right: {
            type: "menu",
            message: "right",
            choices: [{ id: "1", label: "End", target: "end" }],
          },
          start: {
            type: "menu",
            message: "start",
            choices: [
              { id: "1", label: "Right first", target: "right" },
              { id: "2", label: "Left second", target: "left" },
              {
                id: "3",
                label: "Unavailable",
                target: "disabled",
                enabled: false,
              },
            ],
          },
        },
      }),
    ).toEqual([
      { id: "start", depth: 0 },
      { id: "right", depth: 1 },
      { id: "left", depth: 1 },
      { id: "end", depth: 2 },
      { id: "disabled", depth: 3 },
    ]);
  });
});

describe("menu navigation graph", () => {
  it("shows history-based return options without inventing a fixed parent arrow", () => {
    const menu = returnFixture();
    menu.automatic_return = false;
    const before = buildMenuGraph(menu);
    menu.automatic_return = true;
    const graph = buildMenuGraph(menu);
    expect(
      graph.nodes.find((node) => node.id === "shared")!.data,
    ).toMatchObject({ automaticReturn: true, returnLabel: "Retour" });
    expect(
      graph.nodes.find((node) => node.id === "entry")!.data.automaticReturn,
    ).toBe(false);
    expect(
      graph.nodes.find((node) => node.id === "done")!.data.automaticReturn,
    ).toBe(false);
    expect(graph.edges).toEqual(before.edges);
    expect(graph.layoutKey).toBe(before.layoutKey);
  });
  it("shows friendly names with stable IDs without changing menu text or layout", () => {
    const menu = fixtureMenu();
    const before = buildMenuGraph(menu);
    menu.nodes.entry.name = " Currency selector ";
    const graph = buildMenuGraph(menu);
    expect(graph.nodes[0]).toMatchObject({
      id: "entry",
      ariaLabel: "Currency selector",
      data: { name: "Currency selector", title: menu.nodes.entry.title },
    });
    expect(graph.nodes[1].data.name).toBe("Done");
    expect(graph.layoutKey).toBe(before.layoutKey);
    expect(menu.nodes.entry.name).toBe(" Currency selector ");
  });
  it("uses short legacy labels without message text or generated ID suffixes", () => {
    const menu = fixtureMenu();
    const id = `node_usd_welcome_${"a".repeat(32)}`;
    menu.nodes[id] = {
      title: "A long subscriber-facing message that is not a node name",
      end_of_session: true,
      choices: [],
    };
    menu.nodes.entry.choices.push({
      input: "2",
      label: "Other",
      target: id,
      enabled: true,
    });
    const graph = buildMenuGraph(menu);
    expect(graph.nodes.find((node) => node.id === id)).toMatchObject({
      id,
      data: { name: "usd_welcome", title: menu.nodes[id].title },
    });
    const before = graph.layoutKey;
    menu.nodes[id].title = "A different subscriber message";
    const updated = buildMenuGraph(menu);
    expect(updated.nodes.find((node) => node.id === id)!.data.name).toBe(
      "usd_welcome",
    );
    menu.nodes[id].name = id;
    expect(
      buildMenuGraph(menu).nodes.find((node) => node.id === id)!.data.name,
    ).toBe("usd_welcome");
    menu.nodes[id].name = "My welcome";
    expect(
      buildMenuGraph(menu).nodes.find((node) => node.id === id)!.data.name,
    ).toBe("My welcome");
    expect(updated.layoutKey).toBe(before);
  });
  it("groups parallel choices, retains descriptions and never links unsupported choices", () => {
    const menu = fixtureMenu();
    menu.nodes.entry.choices.push({
      input: "2",
      label: "Another route {rate}",
      target: "done",
      enabled: true,
    });
    const original = JSON.stringify(menu);
    const graph = buildMenuGraph(menu);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({
      source: "entry",
      target: "done",
      label: "1, 2",
      markerEnd: expect.any(Object),
    });
    expect(graph.edges[0].ariaLabel).toContain("Another route 2.00 X");
    expect(
      graph.nodes
        .find((node) => node.id === "entry")!
        .data.choices.some((choice) => !choice.enabled),
    ).toBe(true);
    expect(JSON.stringify(menu)).toBe(original);
  });
  it("separates return and self-loop handles without calling a terminal shortcut a return", () => {
    const menu = fixtureMenu();
    menu.nodes.middle = {
      title: "Middle",
      end_of_session: false,
      choices: [
        { input: "0", label: "Back", target: "entry", enabled: true },
        { input: "1", label: "Finish", target: "done", enabled: true },
      ],
    };
    menu.nodes.entry.choices.push(
      { input: "2", label: "Middle", target: "middle", enabled: true },
      { input: "0", label: "Reset", target: "entry", enabled: true },
    );
    const graph = buildMenuGraph(menu);
    for (const source of ["entry", "middle"])
      expect(
        graph.edges.find(
          (edge) => edge.source === source && edge.target === "entry",
        ),
      ).toMatchObject({
        sourceHandle: "return-out",
        targetHandle: "return-in",
        className: "menu-route route-return",
      });
    expect(
      graph.edges.find(
        (edge) => edge.source === "middle" && edge.target === "done",
      )!.className,
    ).toBe("menu-route route-forward");
  });
  it("keeps default, conditional and action-error routes distinct and ignores missing targets", () => {
    const menu = integrationFixture();
    menu.nodes.entry.choices[0].branches = [
      { variable: "balance", equals: 0, target: "done" },
    ];
    menu.actions!.fetch_balance.on_error_target = "done";
    menu.nodes.entry.on_enter = ["fetch_balance"];
    menu.nodes.entry.choices.push({
      input: "8",
      label: "Missing",
      target: "missing",
      enabled: true,
    });
    const graph = buildMenuGraph(menu);
    expect(graph.edges.map((edge) => edge.className)).toEqual(
      expect.arrayContaining([
        "menu-route route-forward",
        "menu-route route-conditional",
        "menu-route route-error",
      ]),
    );
    expect(graph.edges.some((edge) => edge.target === "missing")).toBe(false);
    expect(
      graph.edges.find(
        (edge) => edge.className === "menu-route route-conditional",
      )!.ariaLabel,
    ).toContain("balance = 0");
  });
  it("places unreachable nodes separately and spaces measured, enlarged cards without overlap", () => {
    const menu = fixtureMenu();
    menu.nodes.other = { title: "Other", end_of_session: true, choices: [] };
    menu.nodes.orphan = {
      title: "Unreachable",
      end_of_session: true,
      choices: [],
    };
    menu.nodes.entry.choices.push({
      input: "2",
      label: "Other",
      target: "other",
      enabled: true,
    });
    const graph = buildMenuGraph(menu);
    expect(
      graph.nodes.find((node) => node.id === "orphan")!.data.unreachable,
    ).toBe(true);
    const nodes = positionMenuNodes(
      graph.nodes.map((node) => ({
        ...node,
        measured: { width: 512, height: 576 },
      })),
    );
    const first = nodes.find((node) => node.id === "done")!,
      second = nodes.find((node) => node.id === "other")!;
    expect(
      Math.abs(first.position.y - second.position.y),
    ).toBeGreaterThanOrEqual(576);
    expect(
      first.position.x - nodes.find((node) => node.id === "entry")!.position.x,
    ).toBeGreaterThanOrEqual(512);
  });
});

describe("saved canvas placement", () => {
  it("separates colliding measured cards without changing their IDs, content or source positions", () => {
    const graph = buildMenuGraph(returnFixture());
    const nodes = graph.nodes.map((node) => ({
      ...node,
      position: { x: -100, y: -50 },
      measured: { width: 380, height: 520 },
    }));
    const result = separateOverlappingNodes(nodes);
    for (let index = 0; index < result.length; index++) {
      expect(result[index].id).toBe(nodes[index].id);
      expect(result[index].data).toBe(nodes[index].data);
      expect(nodes[index].position).toEqual({ x: -100, y: -50 });
      if (index)
        expect(result[index].position.y).toBeGreaterThan(
          result[index - 1].position.y + result[index - 1].measured.height,
        );
    }
    expect(separateOverlappingNodes(result)).toBe(result);
  });
  it("keeps an existing separated layout and resolves collisions before dimensions are measured", () => {
    const nodes = buildMenuGraph(fixtureMenu()).nodes;
    expect(separateOverlappingNodes(nodes)).toBe(nodes);
    const overlapping = nodes.map((node) => ({
      ...node,
      position: { x: 0, y: 0 },
    }));
    const placed = separateOverlappingNodes(overlapping);
    expect(placed[1].position.y).toBeGreaterThan(placed[0].position.y);
    const resized = placed.map((node) => ({
      ...node,
      measured: { width: 400, height: 700 },
    }));
    expect(separateOverlappingNodes(resized)[1].position.y).toBeGreaterThan(
      resized[0].position.y + resized[0].measured.height,
    );
  });
});

describe("live configuration rules", () => {
  it("uses friendly fallbacks and distinguishes duplicate labels without exposing or changing IDs", () => {
    const generated = `connector_${"a".repeat(32)}`;
    const items = {
      first: { name: "Billing" },
      second: { name: "Billing" },
      third: { name: "Billing · 1" },
      [generated]: {},
      legacy_lookup: {},
    };
    const before = JSON.stringify(items);
    expect(resourceLabels(items, "Unnamed connector")).toEqual({
      first: "Billing · 2",
      second: "Billing · 3",
      third: "Billing · 1",
      [generated]: "Unnamed connector",
      legacy_lookup: "Legacy lookup",
    });
    expect(JSON.stringify(items)).toBe(before);
  });
  it("allows history Return as an exit without enabling unverified choices or unvisited parents", () => {
    const menu = returnFixture();
    delete menu.nodes.deep;
    menu.nodes.entry.choices.push({
      input: "3",
      label: "Finish",
      target: "done",
      enabled: true,
    });
    menu.nodes.shared.choices = [
      { input: "9", label: "Unverified", target: null, enabled: false },
    ];
    expect(validateMenu(menu)).toEqual([]);
    menu.automatic_return = false;
    expect(validateMenu(menu)).toContain("shared: no path to a terminal node.");
    menu.automatic_return = true;
    menu.nodes.orphan = {
      title: "Unvisited parent",
      end_of_session: false,
      choices: [
        { input: "1", label: "Shared", target: "shared", enabled: true },
      ],
    };
    expect(validateMenu(menu)).toEqual(["orphan: unreachable from entry."]);
    delete menu.nodes.orphan;
    for (const id of ["left", "right"])
      menu.nodes[id].choices.push({
        input: "0",
        label: "Blocked",
        target: null,
        enabled: false,
      });
    expect(validateMenu(menu)).toContain("shared: no path to a terminal node.");
  });
  it("validates optional automatic-return settings and declared label templates", () => {
    const menu = returnFixture();
    expect(validateMenu(menu)).toEqual([]);
    for (const value of ["", "x".repeat(257), "{missing}", 42]) {
      Object.assign(menu, { return_label: value });
      expect(validateMenu(menu)).toEqual(
        expect.arrayContaining([expect.stringContaining("Return label")]),
      );
    }
    menu.return_label = "Return {rate}";
    expect(validateMenu(menu)).toEqual([]);
    Object.assign(menu, { automatic_return: "true" });
    expect(validateMenu(menu)).toEqual([
      expect.stringContaining("Automatic return"),
    ]);
  });
  it("accepts optional node names as metadata and rejects invalid names", () => {
    const menu = fixtureMenu();
    menu.nodes.entry.name = "Currency selector {editor_only}";
    expect(validateMenu(menu)).toEqual([]);
    menu.nodes.entry.name = "x".repeat(121);
    expect(validateMenu(menu)).toEqual([
      expect.stringContaining("friendly name"),
    ]);
    Object.assign(menu.nodes.entry, { name: 123 });
    expect(validateMenu(menu)).toEqual([
      expect.stringContaining("friendly name"),
    ]);
  });
  it("generates valid identifiers without overwriting an existing identifier on collision", () => {
    const random = vi
      .fn()
      .mockImplementationOnce((bytes: Uint8Array) => bytes.fill(0))
      .mockImplementationOnce((bytes: Uint8Array) => bytes.fill(1));
    vi.stubGlobal("crypto", { getRandomValues: random });
    const existing = { [`connector_${"00".repeat(16)}`]: {} };
    const id = generateId("connector", existing);
    expect(validId.test(id)).toBe(true);
    expect(Object.hasOwn(existing, id)).toBe(false);
    expect(random).toHaveBeenCalledTimes(2);
  });
  it("preserves exact text and replaces only declared templates", () => {
    const menu = fixtureMenu();
    expect(resolveText(menu.nodes.entry.title, menu.variables)).toBe(
      "Fixture entry  \n2.00 X",
    );
    expect(resolveText(" {missing} ", menu.variables)).toBe(" {missing} ");
    expect(validateMenu(menu)).toEqual([]);
  });
  it("rejects disabled linked routes, enabled null targets and unknown placeholders", () => {
    const menu = fixtureMenu();
    menu.nodes.entry.choices[0].target = null;
    menu.nodes.entry.choices[1].target = "done";
    menu.nodes.entry.title = "{unknown}";
    expect(validateMenu(menu)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("enabled choices need"),
        expect.stringContaining("disabled choices must"),
        expect.stringContaining("unknown variable"),
      ]),
    );
  });
  it("rejects disconnected menus and cycles with no terminal path", () => {
    const menu = fixtureMenu();
    menu.nodes.entry.choices[0].target = "entry";
    menu.nodes.orphan = {
      title: "Fixture orphan",
      end_of_session: true,
      choices: [],
    };
    expect(validateMenu(menu)).toEqual(
      expect.arrayContaining([
        "entry: no path to a terminal node.",
        "done: unreachable from entry.",
        "orphan: unreachable from entry.",
      ]),
    );
  });
  it("validates connector references, idempotency, response mappings and action assignments", () => {
    const menu = integrationFixture();
    expect(validateMenu(menu)).toEqual([]);
    menu.actions!.fetch_balance.method = "POST";
    menu.actions!.fetch_balance.result_variables = {
      undeclared: "not-a-pointer",
    };
    menu.connectors!.fixture_app.auth_secret = "actual-credential-value";
    menu.nodes.entry.on_enter = ["missing"];
    expect(validateMenu(menu)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("mutating actions require"),
        expect.stringContaining("not declared"),
        expect.stringContaining("JSON pointer"),
        expect.stringContaining("environment reference"),
        expect.stringContaining("existing action IDs"),
      ]),
    );
  });
  it("validates REST formats, request templates and managed headers without changing legacy menus", () => {
    const menu = integrationFixture();
    menu.connectors!.fixture_app.headers = { "X-Session": "{session_id}" };
    menu.connectors!.fixture_app.query_params = { locale: "fr" };
    Object.assign(menu.actions!.fetch_balance, {
      method: "POST",
      idempotent: true,
      body_type: "json",
      body: ["{input}", { active: true }],
      query_params: { tag: ["first", "second"] },
      headers: { "X-Account": "{mobile_number}" },
    });
    expect(validateMenu(menu)).toEqual([]);
    menu.actions!.fetch_balance.headers = {
      "Idempotency-Key": "override",
      "X-Input": "{missing}",
    };
    expect(validateMenu(menu)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("transport headers are managed"),
        expect.stringContaining("undeclared request variable"),
      ]),
    );
    menu.actions!.fetch_balance.headers = {};
    menu.actions!.fetch_balance.body_type = "multipart";
    menu.actions!.fetch_balance.form_fields = { message: "{input}" };
    expect(validateMenu(menu)).toEqual([]);
    menu.actions!.fetch_balance.content_type = "multipart/form-data";
    expect(validateMenu(menu)).toContain(
      "fetch_balance: multipart requires text fields and an automatically generated content type.",
    );
    menu.actions!.fetch_balance.body_type = "json";
    menu.actions!.fetch_balance.body = [Infinity];
    expect(validateMenu(menu)).toContain(
      "fetch_balance: JSON numbers must be finite.",
    );
  });
  it.each(["connectors", "actions"] as const)(
    "validates optional friendly names in %s without requiring names in older menus",
    (collection) => {
      const menu = integrationFixture();
      expect(validateMenu(menu)).toEqual([]);
      const item = Object.values(menu[collection]!)[0];
      item.name = "Customer-friendly name";
      expect(validateMenu(menu)).toEqual([]);
      item.name = "x".repeat(121);
      expect(validateMenu(menu)).toEqual([
        expect.stringContaining("friendly name"),
      ]);
      Object.assign(item, { name: 123 });
      expect(validateMenu(menu)).toEqual([
        expect.stringContaining("friendly name"),
      ]);
    },
  );
  it("includes conditional and action error destinations in graph reachability", () => {
    const menu = integrationFixture();
    menu.nodes.conditional = {
      title: "Fixture conditional",
      end_of_session: true,
      choices: [],
    };
    menu.nodes.entry.choices[0].branches = [
      { variable: "balance", equals: 0, target: "conditional" },
    ];
    expect(validateMenu(menu)).toEqual([]);
    menu.nodes.error_route = {
      title: "Fixture error",
      end_of_session: true,
      choices: [],
    };
    menu.actions!.fetch_balance.on_error_target = "error_route";
    menu.nodes.entry.on_enter = ["fetch_balance"];
    expect(validateMenu(menu)).toEqual([]);
  });
  it("reviews additions, deletions and exact string changes without normalizing content", () => {
    const before = fixtureMenu();
    const after = fixtureMenu();
    after.nodes.entry.title = " Changed  ";
    delete after.variables.rate;
    expect(compareMenus(before, after)).toEqual(
      expect.arrayContaining([
        {
          field: "nodes.entry.title",
          before: before.nodes.entry.title,
          after: " Changed  ",
        },
        { field: "variables.rate", before: "2.00 X", after: undefined },
      ]),
    );
  });
  it("combines role and capability checks without enabling viewer edits or editor publishing", () => {
    const customer = { id: "fixture-customer", name: "Fixture customer" };
    expect(
      canEdit({
        role: "viewer",
        can_edit: true,
        can_publish: true,
        ai_configured: false,
        customer,
      }),
    ).toBe(false);
    expect(
      canPublish({
        role: "editor",
        can_edit: true,
        can_publish: true,
        ai_configured: false,
        customer,
      }),
    ).toBe(false);
    expect(
      canPublish({
        role: "admin",
        can_edit: true,
        can_publish: false,
        ai_configured: false,
        customer,
      }),
    ).toBe(false);
  });
});

describe("local simulator without application execution", () => {
  it("retains repeated screen visits, bounds recent history and falls back to entry", () => {
    const menu = returnFixture();
    menu.nodes.deep.choices.push({
      input: "2",
      label: "Shared again",
      target: "shared",
      enabled: true,
    });
    let state = idleSimulation;
    for (const input of [
      "",
      "1",
      "1",
      ...Array.from({ length: 130 }, () => ["1", "2"]).flat(),
    ])
      state = simulate(menu, state, input);
    for (let i = 0; i < 256; i++) {
      state = simulate(menu, state, "0");
      expect(state.nodeId).toBe(i % 2 === 0 ? "deep" : "shared");
    }
    expect(simulate(menu, state, "0")).toMatchObject({
      nodeId: "entry",
      history: [],
    });
  });
  it.each([
    ["1", "left"],
    ["2", "right"],
  ])(
    "returns through actual visited history from parent %s",
    (input, parent) => {
      const menu = returnFixture();
      let state = idleSimulation;
      for (const value of ["", input, "1", "1"])
        state = simulate(menu, state, value);
      expect(state).toMatchObject({
        nodeId: "deep",
        history: ["entry", parent, "shared"],
      });
      state = simulate(menu, state, "0");
      expect(state).toMatchObject({
        nodeId: "shared",
        history: ["entry", parent],
      });
      state = simulate(menu, state, "0");
      expect(state).toMatchObject({ nodeId: parent, history: ["entry"] });
      expect(simulate(menu, state, "0")).toEqual({
        nodeId: "entry",
        status: "active",
        history: [],
      });
    },
  );
  it("keeps history on invalid, unsupported and self-loop input, and clears it on reset or end", () => {
    const menu = returnFixture();
    menu.nodes.left.choices.push({
      input: "9",
      label: "Unverified",
      target: null,
      enabled: false,
    });
    let state = simulate(menu, simulate(menu, idleSimulation, ""), "1");
    for (const input of ["2", "bad", "9"]) state = simulate(menu, state, input);
    expect(state).toMatchObject({
      nodeId: "left",
      history: ["entry"],
      status: "unsupported",
    });
    expect(simulate(menu, state, "0")).toMatchObject({
      nodeId: "entry",
      history: [],
    });
    expect(simulate(menu, state, "")).toMatchObject({
      nodeId: "entry",
      history: [],
    });
    for (const input of ["1", "1", "1"]) state = simulate(menu, state, input);
    expect(state).toMatchObject({
      nodeId: "done",
      status: "terminal",
      history: [],
    });
    expect(simulate(menu, state, "0")).toBe(state);
  });
  it.each([true, false])(
    "gives explicit 0 choices precedence when enabled=%s",
    (enabled) => {
      const menu = returnFixture();
      menu.nodes.shared.choices.push({
        input: "0",
        label: "Existing zero",
        target: enabled ? "done" : null,
        enabled,
      });
      let state = idleSimulation;
      for (const input of ["", "1", "1"]) state = simulate(menu, state, input);
      expect(hasAutomaticReturn(menu, "shared")).toBe(false);
      expect(simulate(menu, state, "0")).toMatchObject({
        nodeId: enabled ? "done" : "shared",
        status: enabled ? "terminal" : "unsupported",
      });
    },
  );
  it("unwinds configured zero back routes rather than making history loop", () => {
    const menu = returnFixture();
    menu.nodes.shared.choices.push({
      input: "0",
      label: "Back",
      target: "left",
      enabled: true,
    });
    let state = idleSimulation;
    for (const input of ["", "1", "1", "0", "1", "0"])
      state = simulate(menu, state, input);
    expect(simulate(menu, state, "0")).toMatchObject({
      nodeId: "entry",
      history: [],
    });
  });
  it("starts only from empty input, invalid stays, disabled is unsupported and terminal stops", () => {
    const menu = fixtureMenu();
    expect(simulate(menu, idleSimulation, "1").status).toBe("unsupported");
    const started = simulate(menu, idleSimulation, "");
    expect(started).toEqual({ nodeId: "entry", status: "active" });
    expect(simulate(menu, started, "bad")).toEqual({
      nodeId: "entry",
      status: "invalid",
    });
    expect(simulate(menu, started, "9")).toEqual({
      nodeId: "entry",
      status: "unsupported",
    });
    const terminal = simulate(menu, started, "1");
    expect(terminal).toEqual({ nodeId: "done", status: "terminal" });
    expect(simulate(menu, terminal, "")).toBe(terminal);
  });
  it("does not invent retrieved data or follow routes requiring live actions", () => {
    const menu = integrationFixture();
    const started = simulate(menu, idleSimulation, "");
    menu.nodes.entry.choices[0].actions = ["fetch_balance"];
    expect(simulate(menu, started, "1")).toEqual({
      nodeId: "entry",
      status: "unsupported",
    });
    menu.nodes.entry.choices[0].actions = [];
    menu.nodes.entry.choices[0].branches = [
      { variable: "balance", equals: 0, target: "done" },
    ];
    expect(simulate(menu, started, "1").status).toBe("unsupported");
    menu.nodes.entry.on_enter = ["fetch_balance"];
    expect(simulate(menu, idleSimulation, "").status).toBe("unsupported");
  });
});
