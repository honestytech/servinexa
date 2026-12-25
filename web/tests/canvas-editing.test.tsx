import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalJson,
  parseCapability,
  parseExperience,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import {
  addCanvasStep,
  canvasDefinition,
  changeCanvasStepType,
  connectStep,
  deleteCanvasSteps,
  duplicateCanvasSteps,
  editCanvas,
  stepRoutes,
} from "../lib/canvas-editing";
import {
  orderExperienceNodes,
  separateOverlappingNodes,
} from "../lib/canvas-layout";
import {
  arrangeExperienceNodes,
  canvasReturnLanes,
  canvasReturnPath,
} from "../lib/canvas-auto-arrange";
import {
  absoluteCanvasNodes,
  apiFlowConnections,
  apiCallPosition,
  canvasApiConnectors,
  realApiLayoutPositions,
} from "../lib/canvas-api-connectors";
import { useEditHistory } from "../lib/use-edit-history";
import CanvasStepEditor from "../components/canvas-step-editor";
import { render } from "./render";
import { menuDocument } from "../lib/control-workspace";
import { fixtureMenu } from "./fixtures";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

function fixture(name = "job-alert-shared.mock"): ExperienceDocument {
  const value = JSON.parse(readFileSync(`../demos/${name}.json`, "utf8"));
  return {
    definition: canonicalJson(parseExperience(value.experience)),
    capabilities: canonicalJson(value.capabilities ?? [], false),
    canvas: { positions: {}, names: {} },
  };
}

function listFixture() {
  return editCanvas(fixture(), (definition) => {
    definition.schema_version = "1.3";
    definition.variables.items = {
      type: "array",
      items: { type: "string", maxLength: 40 },
      max_items: 3,
      sensitivity: "public",
      persistence: "conversation",
    };
    definition.variables.selected_item = {
      type: "string",
      max_length: 40,
      sensitivity: "public",
      persistence: "conversation",
    };
    definition.nodes.currency = {
      type: "menu",
      message: "currency",
      choices: [],
      list: {
        variable: "items",
        selected_variable: "selected_item",
        target: "welcome",
        empty_target: "goodbye",
      },
    };
  });
}

describe("shared API connectors", () => {
  it("keeps the basic flow connected through labeled call links and reveals only the inspected API wiring", () => {
    const { document, definition, nodes } = rental();
    const [connector] = canvasApiConnectors(document, nodes);
    const members = new Map(
      connector.calls.map((call) => [call.id, connector.id]),
    );
    const edges = Object.entries(definition.nodes).flatMap(([id, step]) =>
      stepRoutes(step).flatMap((route) =>
        route.target
          ? [
              {
                id: `${id}:${route.key}:${route.target}`,
                source: id,
                target: route.target,
                hidden: route.key === "failure",
                data: { failure: route.key === "failure" },
              },
            ]
          : [],
      ),
    );
    const before = structuredClone(edges);
    const shown = apiFlowConnections(
      definition,
      edges,
      members,
      "home",
      null,
      "selected",
    ).filter((edge) => !edge.hidden);
    const wires = shown.filter(
      (edge) => members.has(edge.source) || members.has(edge.target),
    );
    expect(wires).toHaveLength(1);
    expect(wires[0].source).toBe("home");
    const deselected = apiFlowConnections(
      definition,
      edges,
      members,
      [],
      null,
      "selected",
    ).filter((edge) => !edge.hidden);
    expect(
      deselected.some(
        (edge) => members.has(edge.source) || members.has(edge.target),
      ),
    ).toBe(false);
    expect(deselected.some((edge) => edge.data?.apiCalls)).toBe(true);
    expect(deselected.some((edge) => edge.type === "apiHandoff")).toBe(false);
    const apiEntry = apiFlowConnections(
      { ...definition, entry: "load_leases" },
      edges,
      members,
      [],
      null,
      "selected",
    );
    expect(
      apiEntry
        .filter((edge) => !edge.hidden)
        .some((edge) => members.has(edge.source) || members.has(edge.target)),
    ).toBe(false);
    const multiple = apiFlowConnections(
      definition,
      edges,
      members,
      ["load_leases", "next_receipts"],
      null,
      "selected",
    );
    expect(
      multiple.find((edge) => edge.id === "load_leases:success:leases")?.hidden,
    ).toBe(false);
    expect(
      multiple.find((edge) => edge.id === "next_receipts:success:receipts")
        ?.hidden,
    ).toBe(false);
    for (const edge of edges.filter(
      (edge) =>
        !edge.data.failure &&
        !members.has(edge.source) &&
        !members.has(edge.target),
    ))
      expect(shown.some((visible) => visible.id === edge.id)).toBe(true);
    for (const edge of edges.filter(
      (edge) =>
        !edge.data.failure &&
        !members.has(edge.source) &&
        !members.has(edge.target),
    ))
      expect(deselected.some((visible) => visible.id === edge.id)).toBe(true);
    for (const call of connector.calls.filter(
      (call) => call.id !== "load_leases",
    )) {
      const step = definition.nodes[call.id];
      if (step.type !== "action") throw new Error("Action required");
      const handoffs = shown.filter((edge) =>
        (edge.data?.apiCalls as string[] | undefined)?.includes(call.id),
      );
      expect(handoffs.length).toBeGreaterThan(0);
      expect(
        handoffs.every(
          (edge) =>
            edge.target === step.success &&
            edge.reconnectable === false &&
            edge.deletable === false,
        ),
      ).toBe(true);
    }
    const inspected = apiFlowConnections(
      definition,
      edges,
      members,
      "unavailable",
      "next_leases:failure:unavailable",
      "selected",
    );
    expect(
      inspected.find((edge) => edge.id === "next_leases:success:leases")
        ?.hidden,
    ).toBe(true);
    expect(
      inspected.find((edge) => edge.id === "load_leases:success:leases")
        ?.hidden,
    ).toBe(true);
    expect(
      apiFlowConnections(definition, edges, members, "home", null, "all"),
    ).toEqual(edges);
    const hidden = apiFlowConnections(
      definition,
      edges,
      members,
      ["load_leases"],
      null,
      "hidden",
    ).filter((edge) => !edge.hidden);
    expect(
      hidden.some(
        (edge) => members.has(edge.source) || members.has(edge.target),
      ),
    ).toBe(false);
    expect(hidden.some((edge) => edge.type === "apiHandoff")).toBe(false);
    expect(hidden.filter((edge) => edge.data?.apiCalls).length).toBeGreaterThan(
      0,
    );
    expect(edges).toEqual(before);
  });

  it("keeps API-chain and branch outcomes connected without exposing unselected connector links", () => {
    const { document, definition, nodes } = rental();
    const [connector] = canvasApiConnectors(document, nodes);
    const members = new Map(
      connector.calls.map((call) => [call.id, connector.id]),
    );
    const edges = [
      { id: "in", source: "home", target: "load_leases" },
      { id: "chain", source: "load_leases", target: "next_leases" },
      { id: "out", source: "next_leases", target: "leases" },
    ];
    const shown = apiFlowConnections(
      definition,
      edges,
      members,
      "unavailable",
      null,
      "selected",
    );
    expect(shown.find((edge) => edge.data?.apiCalls)).toMatchObject({
      source: "home",
      target: "leases",
      data: { apiCalls: ["load_leases", "next_leases"] },
    });
    const branches = apiFlowConnections(
      definition,
      [...edges, { id: "alternate", source: "next_leases", target: "history" }],
      members,
      "unavailable",
      null,
      "selected",
    );
    expect(branches.find((edge) => edge.id === "out")?.hidden).toBe(true);
    expect(branches.find((edge) => edge.id === "alternate")?.hidden).toBe(true);
    expect(
      branches
        .filter((edge) => edge.data?.apiCalls)
        .map((edge) => edge.target)
        .sort(),
    ).toEqual(["history", "leases"]);
    const cyclic = apiFlowConnections(
      definition,
      [
        ...edges.slice(0, 2),
        { id: "cycle", source: "next_leases", target: "load_leases" },
      ],
      members,
      "unavailable",
      null,
      "selected",
    );
    expect(cyclic.some((edge) => !edge.hidden)).toBe(false);
  });

  function rental() {
    const document = JSON.parse(
      readFileSync("../demos/rent-service.studio.json", "utf8"),
    ) as ExperienceDocument;
    const definition = canvasDefinition(document);
    const nodes = Object.keys(definition.nodes).map((id) => ({
      id,
      data: {},
      position: document.canvas.positions[id] ?? { x: 0, y: 0 },
      measured: { width: 256, height: 220 },
    }));
    return { document, definition, nodes };
  }

  it("keeps explicitly selected API edges visible without selected endpoint nodes, except in Hidden mode", () => {
    const { document, definition, nodes } = rental();
    const [connector] = canvasApiConnectors(document, nodes);
    const members = new Map(
      connector.calls.map((call) => [call.id, connector.id]),
    );
    const edge = {
      id: "selected",
      source: "load_leases",
      target: "leases",
      selected: true,
    };
    expect(
      apiFlowConnections(definition, [edge], members, [], null, "selected")[0]
        .hidden,
    ).toBeFalsy();
    expect(
      apiFlowConnections(definition, [edge], members, [], null, "hidden")[0]
        .hidden,
    ).toBe(true);
  });

  it("connects a grouped API entry chain to its first ordinary screen without showing real API wires", () => {
    const { document, definition, nodes } = rental();
    const [connector] = canvasApiConnectors(document, nodes);
    const members = new Map(
      connector.calls.map((call) => [call.id, connector.id]),
    );
    const edges = [
      { id: "entry", source: "load_leases", target: "next_leases" },
      { id: "out", source: "next_leases", target: "leases" },
    ];
    for (const mode of ["selected", "hidden"] as const) {
      const visible = apiFlowConnections(
        { ...definition, entry: "load_leases" },
        edges,
        members,
        [],
        null,
        mode,
      ).filter((edge) => !edge.hidden);
      expect(visible).toHaveLength(1);
      expect(visible[0]).toMatchObject({
        source: connector.id,
        sourceHandle: "continuation",
        target: "leases",
        data: { apiCalls: ["load_leases", "next_leases"], showApiLabel: false },
        reconnectable: false,
      });
    }
  });

  it("merges reconvergent caller routes without dropping branch metadata or expanding paths exponentially", () => {
    const { document, definition, nodes } = rental();
    const [connector] = canvasApiConnectors(document, nodes);
    const members = new Map(
      connector.calls.map((call) => [call.id, connector.id]),
    );
    const edges = [
      { id: "in", source: "home", target: "load_leases" },
      {
        id: "left",
        source: "load_leases",
        target: "next_leases",
        label: "Left",
      },
      { id: "right", source: "load_leases", target: "enroll", label: "Right" },
      { id: "left-join", source: "next_leases", target: "load_lease" },
      { id: "right-join", source: "enroll", target: "load_lease" },
      { id: "out", source: "load_lease", target: "leases" },
    ];
    const projected = apiFlowConnections(
      definition,
      edges,
      members,
      [],
      null,
      "hidden",
    ).filter((edge) => edge.data?.apiCalls);
    expect(projected).toHaveLength(1);
    expect(new Set(projected[0].data?.apiCalls as string[])).toEqual(
      new Set(["load_leases", "next_leases", "enroll", "load_lease"]),
    );
    expect(new Set(projected[0].data?.apiRoutes as string[])).toEqual(
      new Set(edges.slice(1).map((edge) => edge.id)),
    );
    expect(projected[0].label).toContain("Left");
    expect(projected[0].label).toContain("Right");
    const cyclic = apiFlowConnections(
      definition,
      [...edges, { id: "back", source: "load_lease", target: "load_leases" }],
      members,
      [],
      null,
      "hidden",
    );
    expect(cyclic.filter((edge) => edge.data?.apiCalls)).toHaveLength(1);
  });

  it("preserves connector anchors across caller reordering, removal and addition", () => {
    const { document, definition, nodes } = rental();
    const [connector] = canvasApiConnectors(document, nodes);
    const anchor = { x: 5100, y: 120 };
    const positions = {
      ...document.canvas.positions,
      ...realApiLayoutPositions({ [connector.id]: anchor }, [connector]),
    };
    const saved = { ...document, canvas: { ...document.canvas, positions } };
    const previous = {
      connectors: canvasApiConnectors(saved, nodes),
      positions,
    };
    const reordered = structuredClone(definition);
    if (reordered.nodes.home.type !== "menu") throw new Error("Menu required");
    reordered.nodes.home.choices.reverse();
    const changed = { ...saved, definition: canonicalJson(reordered) };
    expect(
      canvasApiConnectors(changed, nodes, { previous })[0].position,
    ).toEqual(anchor);
    const removed = nodes.filter((node) => node.id !== connector.calls[2].id);
    expect(canvasApiConnectors(changed, removed)[0].position).toEqual(anchor);
    const extended = structuredClone(reordered);
    extended.nodes.extra_call = structuredClone(extended.nodes.load_leases);
    const added = {
      ...changed,
      definition: canonicalJson(extended),
      canvas: {
        ...saved.canvas,
        positions: { ...positions, extra_call: { x: -500, y: 0 } },
      },
    };
    expect(
      canvasApiConnectors(added, [
        ...nodes,
        { ...nodes[0], id: "extra_call" },
      ])[0].position,
    ).toEqual(anchor);
    const withoutFirst = nodes.filter(
      (node) => node.id !== connector.calls[0].id,
    );
    expect(
      canvasApiConnectors(changed, withoutFirst, { previous })[0].position,
    ).toEqual(anchor);
  });

  it("uses measured header and row heights for every call offset and saved position", () => {
    const { document, nodes } = rental();
    const [initial] = canvasApiConnectors(document, nodes);
    const heights = {
      [initial.id]: 128,
      [initial.calls[0].id]: 164,
      [initial.calls[1].id]: 144,
    };
    const [connector] = canvasApiConnectors(document, nodes, { heights });
    expect(apiCallPosition(0, connector).y).toBe(128);
    expect(apiCallPosition(1, connector).y).toBe(300);
    expect(apiCallPosition(2, connector).y).toBe(452);
    const anchor = { x: 5100, y: 120 };
    const positions = realApiLayoutPositions({ [connector.id]: anchor }, [
      connector,
    ]);
    const saved = { ...document, canvas: { ...document.canvas, positions } };
    const beforeMeasure = canvasApiConnectors(saved, nodes);
    expect(
      canvasApiConnectors(saved, nodes, {
        heights,
        previous: { connectors: beforeMeasure, positions },
      })[0].position,
    ).toEqual(anchor);
    expect(connector.height).toBeGreaterThan(
      apiCallPosition(connector.calls.length - 1, connector).y +
        connector.calls.at(-1)!.height,
    );
  });

  it("groups the twelve opted-in rental callers behind one connector without merging their eight typed contracts", async () => {
    const { document, definition, nodes } = rental();
    const before = structuredClone(document);
    const connectors = canvasApiConnectors(document, nodes);
    expect(connectors).toHaveLength(1);
    const connector = connectors[0]!;
    expect(connector.name).toBe("rent.tenant");
    expect(connector.calls).toHaveLength(12);
    expect(new Set(connector.calls.map((call) => call.operation)).size).toBe(8);
    const members = new Map(
      connector.calls.map((call) => [call.id, connector.id]),
    );
    const roots = [
      ...nodes.filter((node) => !members.has(node.id)),
      {
        id: connector.id,
        data: {},
        position: connector.position,
        measured: { width: connector.width, height: connector.height },
      },
    ];
    const arranged = await arrangeExperienceNodes(definition, roots, members);
    const positions = realApiLayoutPositions(arranged, connectors);
    expect(Object.keys(positions).sort()).toEqual(
      Object.keys(definition.nodes).sort(),
    );
    const reloaded = canvasApiConnectors(
      { ...document, canvas: { ...document.canvas, positions } },
      nodes,
    );
    expect(reloaded[0].position).toEqual(arranged[connector.id]);
    const projected = absoluteCanvasNodes([
      { id: connector.id, data: {}, position: arranged[connector.id] },
      ...connector.calls.map((call, index) => ({
        id: call.id,
        parentId: connector.id,
        data: {},
        position: apiCallPosition(index),
      })),
    ]);
    for (const call of connector.calls)
      expect(projected.find((node) => node.id === call.id)!.position).toEqual(
        positions[call.id],
      );
    expect(document).toEqual(before);
  });

  it("keeps operation namespaces and versions separate and skips unresolved capabilities", () => {
    const { document, nodes } = rental();
    const caps = JSON.parse(document.capabilities);
    caps[0].execution.operation_id = "other.tenant.leases";
    const altered = { ...document, capabilities: canonicalJson(caps, false) };
    const groups = canvasApiConnectors(altered, nodes);
    expect(groups.map((group) => group.name).sort()).toEqual([
      "other.tenant",
      "rent.tenant",
    ]);
    caps[0].execution.operation_id = "rent.tenant.leases";
    caps[0].execution.operation_version = "2.0";
    expect(
      canvasApiConnectors(
        { ...document, capabilities: canonicalJson(caps, false) },
        nodes,
      ),
    ).toHaveLength(2);
    expect(
      canvasApiConnectors({ ...document, capabilities: "[]" }, nodes),
    ).toEqual([]);
  });

  it("does not combine HTTP calls across different connection IDs or deployment revisions", () => {
    const { document, nodes } = rental();
    const caps = JSON.parse(document.capabilities);
    for (const cap of caps)
      cap.execution = {
        kind: "http",
        integration_revision: "revision_shared",
        method: "GET",
        path: "/records",
      };
    const http = { ...document, capabilities: canonicalJson(caps, false) };
    expect(canvasApiConnectors(http, nodes)).toHaveLength(1);
    const api_connections = Object.fromEntries(
      caps.map(
        (cap: { id: string; contract_version: string }, index: number) => [
          `${cap.id}:${cap.contract_version}`,
          String(index).padStart(32, "0"),
        ],
      ),
    );
    const separated = canvasApiConnectors({ ...http, api_connections }, nodes);
    expect(separated.length).toBeGreaterThan(1);
    expect(
      separated.every(
        (group) =>
          new Set(group.calls.map((call) => call.operation)).size === 1,
      ),
    ).toBe(true);
    for (const cap of caps)
      cap.execution.integration_revision = `revision_${cap.id}`;
    expect(
      canvasApiConnectors(
        { ...http, capabilities: canonicalJson(caps, false) },
        nodes,
      ).every(
        (group) =>
          new Set(group.calls.map((call) => call.operation)).size === 1,
      ),
    ).toBe(true);
  });
});

describe("canvas auto-arrange", () => {
  it("keeps varied-height arranged rental cards stable when reopened", async () => {
    const document = JSON.parse(
      readFileSync("../demos/rent-service.studio.json", "utf8"),
    ) as ExperienceDocument;
    const definition = canvasDefinition(document);
    const heights: Record<string, number> = {
      advance_payment: 287,
      payment_options: 303,
      deposit_payment: 258,
    };
    const nodes = orderExperienceNodes(definition).map(({ id }) => ({
      id,
      data: {},
      position: document.canvas.positions[id],
      measured: { width: 235, height: heights[id] ?? 159 },
    }));
    const positions = await arrangeExperienceNodes(definition, nodes);
    const reopened = separateOverlappingNodes(
      nodes.map((node) => ({ ...node, position: positions[node.id] })),
    );
    expect(
      Object.fromEntries(reopened.map((node) => [node.id, node.position])),
    ).toEqual(positions);
  });

  it("lays out the rental branches without overlap, keeps API steps inline and isolates the shared error node", async () => {
    const document = JSON.parse(
      readFileSync("../demos/rent-service.studio.json", "utf8"),
    ) as ExperienceDocument;
    const before = structuredClone(document);
    const definition = canvasDefinition(document);
    const nodes = Object.keys(definition.nodes).map((id) => ({
      id,
      data: {},
      position: document.canvas.positions[id] ?? { x: 0, y: 0 },
      measured: {
        width: id === "load_leases" ? 320 : 256,
        height: id === "lease_menu" ? 360 : 220,
      },
    }));
    const positions = await arrangeExperienceNodes(definition, nodes);
    expect(Object.keys(positions).sort()).toEqual(
      Object.keys(definition.nodes).sort(),
    );
    expect(positions.load_leases.x).toBeLessThan(positions.leases.x);
    const main = nodes.filter((node) => node.id !== "unavailable");
    expect(positions.unavailable.x).toBeGreaterThan(
      Math.max(
        ...main.map((node) => positions[node.id].x + node.measured.width),
      ),
    );
    for (const [index, node] of nodes.entries())
      for (const other of nodes.slice(index + 1)) {
        const a = positions[node.id],
          b = positions[other.id];
        expect(
          a.x < b.x + other.measured.width &&
            a.x + node.measured.width > b.x &&
            a.y < b.y + other.measured.height &&
            a.y + node.measured.height > b.y,
        ).toBe(false);
      }
    expect(
      await arrangeExperienceNodes(definition, [...nodes].reverse()),
    ).toEqual(positions);
    expect(document).toEqual(before);
  });

  it("keeps incomplete, detached and self-looping steps without changing their routes", async () => {
    const added = addCanvasStep(
      fixture(),
      "menu",
      { x: 5000, y: -200 },
      "Detached",
      "Continue",
    );
    const document = editCanvas(added.document, (definition) => {
      const node = definition.nodes[added.id];
      if (node.type !== "menu") throw new Error("Menu fixture required");
      node.choices.push({
        id: "2",
        label: "Again",
        target: added.id,
        assign: {},
      });
    });
    const before = structuredClone(document);
    const definition = canvasDefinition(document);
    const nodes = Object.keys(definition.nodes).map((id) => ({
      id,
      data: {},
      position: { x: 5000, y: -200 },
    }));
    const positions = await arrangeExperienceNodes(definition, nodes);
    expect(Object.keys(positions).sort()).toEqual(
      Object.keys(definition.nodes).sort(),
    );
    expect(
      Object.values(positions).every(
        ({ x, y }) => Number.isFinite(x) && Number.isFinite(y),
      ),
    ).toBe(true);
    expect(document).toEqual(before);
  });

  it("routes backward and self-loop connections in distinct lanes outside measured cards", () => {
    const nodes = [
      {
        id: "start",
        data: {},
        position: { x: 0, y: -100 },
        measured: { width: 256, height: 300 },
      },
      {
        id: "next",
        data: {},
        position: { x: 500, y: 100 },
        measured: { width: 256, height: 400 },
      },
    ];
    const edges = [
      { id: "forward", source: "start", target: "next" },
      { id: "return", source: "next", target: "start" },
      { id: "loop", source: "next", target: "next" },
    ];
    const lanes = canvasReturnLanes(nodes, edges);
    expect(lanes.has("forward")).toBe(false);
    expect(lanes.size).toBe(2);
    expect(new Set(lanes.values()).size).toBe(2);
    for (const y of lanes.values()) expect(y < -100 || y > 500).toBe(true);
    expect(canvasReturnLanes(nodes, [...edges].reverse())).toEqual(lanes);
  });

  it("leaves same-column and overlapping-column forward routes local", () => {
    const nodes = [
      {
        id: "a",
        data: {},
        position: { x: 0, y: 0 },
        measured: { width: 300, height: 100 },
      },
      {
        id: "b",
        data: {},
        position: { x: 0, y: 200 },
        measured: { width: 300, height: 100 },
      },
      {
        id: "c",
        data: {},
        position: { x: 150, y: 400 },
        measured: { width: 300, height: 100 },
      },
    ];
    expect(
      canvasReturnLanes(nodes, [
        { id: "stack", source: "a", target: "b" },
        { id: "forward", source: "a", target: "c" },
      ]).size,
    ).toBe(0);
  });

  it("routes both return legs around wider cards instead of crossing their content", () => {
    const obstacles = [
      { x: 500, y: 400, width: 240, height: 180 },
      { x: 0, y: 0, width: 300, height: 100 },
      { x: 450, y: 150, width: 360, height: 180 },
      { x: -100, y: 200, width: 360, height: 100 },
    ];
    for (const lane of [-64, 700]) {
      const path = canvasReturnPath(
        { x: 740, y: 490 },
        { x: 0, y: 50 },
        lane,
        obstacles,
      );
      expect(path[0]).toEqual({ x: 740, y: 490 });
      expect(path.at(-1)).toEqual({ x: 0, y: 50 });
      expect(path.some((point) => point.y === lane)).toBe(true);
      for (let index = 1; index < path.length; index++) {
        const a = path[index - 1],
          b = path[index];
        expect(a.x === b.x || a.y === b.y).toBe(true);
        for (const box of obstacles) {
          const crosses =
            a.y === b.y
              ? a.y > box.y &&
                a.y < box.y + box.height &&
                Math.max(a.x, b.x) > box.x &&
                Math.min(a.x, b.x) < box.x + box.width
              : a.x > box.x &&
                a.x < box.x + box.width &&
                Math.max(a.y, b.y) > box.y &&
                Math.min(a.y, b.y) < box.y + box.height;
          expect(crosses).toBe(false);
        }
      }
    }
  });

  it("reduces clearance in narrow manual corridors without falling back through another card", () => {
    const obstacles = [
      { x: 0, y: 200, width: 100, height: 100 },
      { x: 116, y: 200, width: 100, height: 100 },
      { x: 80, y: 0, width: 80, height: 100 },
      { x: -400, y: 0, width: 100, height: 100 },
    ];
    const path = canvasReturnPath(
      { x: 100, y: 250 },
      { x: -400, y: 50 },
      -64,
      obstacles,
    );
    expect(path.length).toBeGreaterThan(4);
    for (let index = 1; index < path.length; index++) {
      const a = path[index - 1],
        b = path[index];
      for (const box of obstacles) {
        expect(
          a.y === b.y
            ? a.y > box.y &&
                a.y < box.y + box.height &&
                Math.max(a.x, b.x) > box.x &&
                Math.min(a.x, b.x) < box.x + box.width
            : a.x > box.x &&
                a.x < box.x + box.width &&
                Math.max(a.y, b.y) > box.y &&
                Math.min(a.y, b.y) < box.y + box.height,
        ).toBe(false);
      }
    }
  });
});

describe("canvas draft operations", () => {
  it("exposes and redirects both required list routes, remaps duplicates and protects incoming list links", () => {
    const original = listFixture();
    expect(stepRoutes(canvasDefinition(original).nodes.currency)).toEqual([
      { key: "list:selection", label: "Item selected", target: "welcome" },
      { key: "list:empty", label: "Empty list", target: "goodbye" },
    ]);
    expect(orderExperienceNodes(canvasDefinition(original))).toContainEqual({
      id: "welcome",
      depth: 1,
    });
    expect(orderExperienceNodes(canvasDefinition(original))).toContainEqual({
      id: "goodbye",
      depth: 1,
    });
    const redirected = connectStep(
      connectStep(original, "currency", "list:selection", "domain"),
      "currency",
      "list:empty",
      "welcome",
    );
    expect(canvasDefinition(redirected).nodes.currency).toMatchObject({
      list: { target: "domain", empty_target: "welcome" },
    });
    expect(() => deleteCanvasSteps(redirected, ["domain"])).toThrow(
      /Redirect incoming/,
    );
    for (const route of ["list:selection", "list:empty"])
      expect(() => connectStep(original, "currency", route, null)).toThrow(
        /required route/,
      );
    const duplicate = duplicateCanvasSteps(
      redirected,
      ["currency", "domain", "welcome"],
      {},
      "copy",
    );
    expect(
      canvasDefinition(duplicate.document).nodes[duplicate.ids[0]!],
    ).toMatchObject({
      list: { target: duplicate.ids[1], empty_target: duplicate.ids[2] },
    });
    expect(canvasDefinition(original).nodes.currency).toMatchObject({
      list: { target: "welcome", empty_target: "goodbye" },
    });
  });

  it("allows disconnected design work without weakening runtime validation or changing the original", () => {
    const original = fixture();
    const added = addCanvasStep(
      original,
      "menu",
      { x: 400, y: 80 },
      "Extra menu",
    );
    expect(() =>
      parseExperience(parseJson(added.document.definition)),
    ).toThrow();
    expect(() =>
      parseExperienceDraft(parseJson(added.document.definition)),
    ).not.toThrow();
    expect(canvasDefinition(original).nodes[added.id]).toBeUndefined();
    let connected = connectStep(
      added.document,
      added.id,
      "choice:0",
      "welcome",
    );
    connected = connectStep(connected, "currency", "choice:0", added.id);
    expect(() =>
      parseExperience(parseJson(connected.definition)),
    ).not.toThrow();
    expect(canvasDefinition(connected).nodes.currency).toMatchObject({
      choices: [{ assign: { currency: "CDF" }, target: added.id }, {}],
    });
    expect(() =>
      editCanvas(connected, (definition) => {
        definition.nodes[added.id] = {
          type: "collect",
          message: "missing",
          variable: "missing",
          next: "missing",
        };
      }),
    ).toThrow();
  });

  it("duplicates a selected subgraph with independent messages and internal connections, leaving execution paths untouched", () => {
    const original = fixture();
    const result = duplicateCanvasSteps(
      original,
      ["welcome", "domain"],
      {
        welcome: { x: 290, y: 40 },
        domain: { x: 580, y: 40 },
      },
      "copy",
    );
    const definition = canvasDefinition(result.document);
    expect(definition.nodes[result.ids[0]!]).toMatchObject({
      type: "menu",
      choices: [{ target: result.ids[1] }, {}],
    });
    expect(definition.nodes.currency).toEqual(
      canvasDefinition(original).nodes.currency,
    );
    expect(definition.nodes[result.ids[0]!]).not.toMatchObject({
      message: "welcome",
    });
    expect(() =>
      parseExperience(parseJson(result.document.definition)),
    ).toThrow();
    const removed = deleteCanvasSteps(result.document, result.ids);
    expect(canvasDefinition(removed)).toEqual(canvasDefinition(original));
  });

  it("pastes copied steps after their originals were deleted without reverting later edits", () => {
    const original = fixture();
    const copy = duplicateCanvasSteps(
      original,
      ["domain"],
      { domain: { x: 40, y: 80 } },
      "copy",
    );
    const id = copy.ids[0]!;
    let current = deleteCanvasSteps(copy.document, [id]);
    current = editCanvas(current, (definition) => {
      definition.name = "Later work";
    });
    const pasted = duplicateCanvasSteps(
      current,
      [id],
      copy.document.canvas.positions,
      "copy",
      copy.document,
    );
    expect(canvasDefinition(pasted.document).name).toBe("Later work");
    expect(
      canvasDefinition(pasted.document).nodes[pasted.ids[0]!],
    ).toMatchObject({ type: "menu" });
  });

  it("protects the entry, shared Goodbye and required incoming routes, while removing menu links safely", () => {
    const original = fixture();
    expect(() => deleteCanvasSteps(original, ["currency"])).toThrow(
      /cannot be deleted/,
    );
    expect(() => deleteCanvasSteps(original, ["goodbye"])).toThrow(
      /cannot be deleted/,
    );
    const removed = deleteCanvasSteps(original, ["domain"]);
    expect(canvasDefinition(removed).nodes.welcome).toMatchObject({
      choices: [{ enabled: false }, {}],
    });
    expect(canvasDefinition(removed).variables).toEqual(
      canvasDefinition(original).variables,
    );
    const api = fixture("api-directed-process.mock");
    expect(() => deleteCanvasSteps(api, ["decide"])).toThrow(
      /Redirect incoming/,
    );
    expect(() => connectStep(api, "request", "next", null)).toThrow(
      /required route/,
    );
    expect(() =>
      connectStep(api, "decide", "route:accepted", "not-a-step"),
    ).toThrow();
  });

  it("reroutes an API output without losing its allowlist, authorization, mappings or failure route", () => {
    const original = fixture("api-directed-process.mock");
    const changed = canvasDefinition(
      connectStep(original, "decide", "route:accepted", "review"),
    );
    expect(changed.nodes.decide).toMatchObject({
      success: "review",
      failure: "failed",
      routing: {
        output: "next_node",
        targets: { accepted: "review", review: "review" },
      },
      authorization: { permission: "process.decide" },
      inputs: { reference: "reference" },
      outputs: { message: "message" },
    });
    expect(() => parseExperience(changed)).toThrow();
    expect(() =>
      addCanvasStep(fixture(), "action", { x: 0, y: 0 }, "API"),
    ).toThrow(/capability/);
  });
});

it.each(["menu", "decision", "action", "end"] as const)(
  "changes an existing collect step to %s without replacing its identity or incoming routes",
  (kind) => {
    const source = fixture("api-directed-process.mock");
    const original = {
      ...source,
      canvas: {
        names: { request: "Order reference" },
        positions: { request: { x: 150, y: 240 } },
      },
    };
    const before = canvasDefinition(original);
    const changed = changeCanvasStepType(original, "request", kind);
    const after = canvasDefinition(changed);
    expect(after.nodes.request.type).toBe(kind);
    expect(after.entry).toBe(before.entry);
    expect(changed.canvas).toEqual(original.canvas);
    expect(Object.keys(after.nodes)).toEqual(Object.keys(before.nodes));
    for (const id of Object.keys(before.nodes).filter((id) => id !== "request"))
      expect(after.nodes[id]).toEqual(before.nodes[id]);
    if ("message" in before.nodes.request)
      expect(after.messages[before.nodes.request.message]).toBe(
        before.messages[before.nodes.request.message],
      );
    expect(canvasDefinition(original).nodes.request.type).toBe("collect");
    if (kind === "action")
      expect(after.nodes.request).toMatchObject({
        inputs: {},
        outputs: {},
        confirmation_required: true,
        authorization: { permission: "invoke" },
      });
  },
);

it("preserves compatible menu navigation and a single outgoing route, and protects shared Goodbye and missing API capabilities", () => {
  const original = fixture();
  const changed = canvasDefinition(
    changeCanvasStepType(original, "currency", "collect"),
  );
  const collected = changed.nodes.currency;
  expect(collected).toMatchObject({
    type: "collect",
    message: "currency",
    next: "welcome",
  });
  if (collected.type !== "collect") throw new Error("Expected collect");
  expect(changed.variables[collected.variable]).toMatchObject({
    type: "string",
    sensitivity: "public",
  });
  expect(() => changeCanvasStepType(original, "goodbye", "menu")).toThrow(
    /shared Goodbye/,
  );
  expect(() => changeCanvasStepType(original, "currency", "action")).toThrow(
    /capability/,
  );
});

it("requires confirmation for an existing node type change and applies compatible unsaved edits as one document update", () => {
  const original = fixture();
  const onApply = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <CanvasStepEditor
      document={original}
      id="currency"
      onApply={onApply}
      onClose={onClose}
    />,
  );
  fireEvent.change(screen.getByLabelText("Step name"), {
    target: { value: "Choose a currency" },
  });
  fireEvent.change(screen.getByLabelText("Step message"), {
    target: { value: "Enter the currency" },
  });
  fireEvent.change(screen.getByLabelText("Node type"), {
    target: { value: "collect" },
  });
  const confirmation = screen.getByRole("dialog", {
    name: "Change node type?",
  });
  expect(confirmation).toHaveTextContent("Choose a currency");
  expect(confirmation).toHaveTextContent("MenuNew typeCollect an answer");
  // Escape in the confirmation keeps the current type and the editor open.
  fireEvent.keyDown(
    within(confirmation).getByRole("button", { name: "Keep current type" }),
    {
      key: "Escape",
    },
  );
  expect(onClose).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("dialog", { name: "Change node type?" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Node type")).toHaveValue("menu");
  fireEvent.change(screen.getByLabelText("Node type"), {
    target: { value: "collect" },
  });
  expect(screen.getByRole("button", { name: "Apply step" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Keep current type" }));
  expect(screen.getByLabelText("Node type")).toHaveValue("menu");
  expect(screen.getByRole("heading", { name: "Menu choices" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Node type"), {
    target: { value: "collect" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Change node type" }));
  expect(onApply).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Save answer to variable")).toBeVisible();
  const latest = editCanvas(original, (definition) => {
    definition.name = "Later canvas work";
  });
  latest.canvas.positions.currency = { x: 420, y: 180 };
  view.rerender(
    <CanvasStepEditor
      document={latest}
      id="currency"
      onApply={onApply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(onApply).toHaveBeenCalledTimes(1);
  const changed = onApply.mock.calls[0][0] as ExperienceDocument;
  expect(changed.canvas.names.currency).toBe("Choose a currency");
  expect(canvasDefinition(changed).messages.currency).toBe(
    "Enter the currency",
  );
  expect(canvasDefinition(changed).nodes.currency.type).toBe("collect");
  expect(canvasDefinition(changed).name).toBe("Later canvas work");
  expect(changed.canvas.positions.currency).toEqual({ x: 420, y: 180 });
  expect(canvasDefinition(original).nodes.currency.type).toBe("menu");
});

it("uses a readable name when editing an existing unnamed generated starter", () => {
  const menu = fixtureMenu();
  menu.invalid_choice_text = "";
  const id = "node_" + "a".repeat(32);
  menu.nodes[id] = { ...menu.nodes.entry, name: id };
  delete menu.nodes.entry;
  menu.start = id;
  const onApply = vi.fn();
  render(
    <CanvasStepEditor
      document={menuDocument(menu)}
      id={id}
      onApply={onApply}
      onClose={() => {}}
    />,
  );
  expect(screen.getByLabelText("Step name")).toHaveValue("Step 1");
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  const changed: ExperienceDocument = onApply.mock.calls[0][0];
  expect(changed.canvas.names[id]).toBe("Step 1");
  expect(canvasDefinition(changed).entry).toBe(id);
});

it("sorts applied choices numerically without detaching routes or assignments", () => {
  const original = editCanvas(fixture(), (definition) => {
    const node = definition.nodes.currency;
    if (node.type !== "menu") throw new Error("Expected menu");
    node.choices = [
      { ...node.choices[0], id: "10" },
      { ...node.choices[1], id: "2" },
      { ...node.choices[0], id: "1" },
      { id: "0", label: "Not connected", enabled: false },
    ];
  });
  const initial = canvasDefinition(original).nodes.currency;
  if (initial.type !== "menu") throw new Error("Expected menu");
  const onApply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="currency"
      onApply={onApply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  const changed = canvasDefinition(onApply.mock.calls[0][0]).nodes.currency;
  if (changed.type !== "menu") throw new Error("Expected menu");
  expect(changed.choices).toEqual([
    initial.choices[3],
    initial.choices[2],
    initial.choices[1],
    initial.choices[0],
  ]);
  expect(initial.choices.map((choice) => choice.id)).toEqual([
    "10",
    "2",
    "1",
    "0",
  ]);
});

it("applies canvas text and choice edits without losing shared assignments", () => {
  const original = fixture();
  let latest = original;
  render(
    <CanvasStepEditor
      document={original}
      id="currency"
      onApply={(document) => {
        latest = document;
      }}
      onClose={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Step name"), {
    target: { value: "Choose currency" },
  });
  fireEvent.change(screen.getByLabelText("Step message"), {
    target: { value: "Select a currency" },
  });
  fireEvent.change(screen.getAllByLabelText("Choice label")[0]!, {
    target: { value: "Congolese francs" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(latest.canvas.names.currency).toBe("Choose currency");
  expect(canvasDefinition(latest).nodes.currency).toMatchObject({
    choices: [
      {
        label: "Congolese francs",
        assign: { currency: "CDF" },
        target: "welcome",
      },
      {},
    ],
  });
  expect(canvasDefinition(original).messages.currency).not.toBe(
    "Select a currency",
  );
});

it("undoes and redoes transactions, clears redo after a new edit, and resets between documents", () => {
  function History() {
    const history = useEditHistory(0);
    return (
      <>
        <output>{history.value}</output>
        <button onClick={() => history.commit((value) => value + 1)}>
          Edit
        </button>
        <button disabled={!history.canUndo} onClick={() => history.undo()}>
          Undo
        </button>
        <button disabled={!history.canRedo} onClick={() => history.redo()}>
          Redo
        </button>
        <button onClick={() => history.reset(9)}>Load</button>
      </>
    );
  }
  render(<History />);
  fireEvent.click(screen.getByText("Edit"));
  fireEvent.click(screen.getByText("Edit"));
  fireEvent.click(screen.getByText("Undo"));
  expect(screen.getByRole("status")).toHaveTextContent("1");
  fireEvent.click(screen.getByText("Redo"));
  expect(screen.getByRole("status")).toHaveTextContent("2");
  fireEvent.click(screen.getByText("Undo"));
  fireEvent.click(screen.getByText("Edit"));
  expect(screen.getByText("Redo")).toBeDisabled();
  fireEvent.click(screen.getByText("Load"));
  expect(screen.getByRole("status")).toHaveTextContent("9");
  expect(screen.getByText("Undo")).toBeDisabled();
});

it("edits choice variables and navigation on the canvas without applying before confirmation", () => {
  const original = fixture();
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="currency"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  const choice = within(screen.getByRole("group", { name: "Choice 1" }));
  fireEvent.click(choice.getByText("Set variables on selection"));
  fireEvent.change(choice.getByRole("combobox", { name: "Variable" }), {
    target: { value: "currency" },
  });
  fireEvent.change(choice.getByRole("textbox", { name: "Value" }), {
    target: { value: "USD" },
  });
  fireEvent.click(choice.getByRole("button", { name: "Set variable" }));
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  fireEvent.click(screen.getByText("Navigation for this step"));
  expect(
    screen.queryByRole("checkbox", {
      name: "0 · Return to the previous screen",
    }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("checkbox", { name: "00 · Return to the main menu" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "99 · Goodbye" }));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(apply).toHaveBeenCalledOnce();
  expect(
    canvasDefinition(apply.mock.calls[0]![0]).nodes.currency,
  ).toMatchObject({
    choices: [{ assign: { currency: "USD" } }, {}],
    navigation: { goodbye: false },
  });
  expect(canvasDefinition(original).nodes.currency).toMatchObject({
    choices: [{ assign: { currency: "CDF" } }, {}],
  });
});

it("keeps menu choices compact and stages typed visibility conditions", () => {
  const original = fixture();
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="currency"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  expect(screen.getAllByLabelText("Choice label")[1]).not.toBeVisible();
  const choice = within(screen.getByRole("group", { name: "Choice 1" }));
  fireEvent.click(choice.getByText("Choice visibility"));
  fireEvent.change(choice.getByRole("combobox", { name: "Show only when" }), {
    target: { value: "currency" },
  });
  fireEvent.change(choice.getByRole("textbox", { name: "Equals" }), {
    target: { value: "USD" },
  });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(
    canvasDefinition(apply.mock.calls[0]![0]).nodes.currency,
  ).toMatchObject({
    choices: [
      {
        when: { variable: "currency", equals: "USD" },
        assign: { currency: "CDF" },
      },
      {},
    ],
  });
  expect(canvasDefinition(original).nodes.currency).not.toMatchObject({
    choices: [{ when: expect.anything() }, {}],
  });
});

it("edits collect bounds and prevents Enter from submitting an invalid field even after another field changes", () => {
  const apply = vi.fn();
  const view = render(
    <CanvasStepEditor
      document={fixture("api-directed-process.mock")}
      id="request"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.keyDown(screen.getByRole("tab", { name: "Content" }), {
    key: "ArrowRight",
  });
  expect(screen.getByRole("tab", { name: "Behaviour" })).toHaveFocus();
  fireEvent.change(screen.getByLabelText("Minimum length"), {
    target: { value: "-" },
  });
  fireEvent.change(screen.getByLabelText("Maximum length"), {
    target: { value: "12" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Content" }));
  expect(screen.getByRole("button", { name: "Apply step" })).toBeDisabled();
  fireEvent.submit(view.container.querySelector("form")!);
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  expect(screen.getByLabelText("Minimum length")).toHaveValue("-");
  fireEvent.change(screen.getByLabelText("Minimum length"), {
    target: { value: "3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(canvasDefinition(apply.mock.calls[0]![0]).nodes.request).toMatchObject(
    {
      validation: { min_length: 3, max_length: 12 },
    },
  );
});

it("edits API mappings, permission and confirmation without losing routing or changing its contract", () => {
  const original = editCanvas(
    fixture("api-directed-process.mock"),
    (definition) => {
      definition.variables.request_id = { ...definition.variables.reference! };
      definition.variables.result = { ...definition.variables.message! };
    },
  );
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="decide"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  fireEvent.click(screen.getByText("Input mappings"));
  fireEvent.change(
    screen.getByRole("combobox", { name: "API input reference" }),
    {
      target: { value: "request_id" },
    },
  );
  fireEvent.click(screen.getByText("Output mappings"));
  fireEvent.change(
    screen.getByRole("combobox", { name: "API output message" }),
    {
      target: { value: "result" },
    },
  );
  fireEvent.change(screen.getByLabelText("Required permission"), {
    target: { value: "process.review" },
  });
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Require confirmation" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  const updated = apply.mock.calls[0]![0] as ExperienceDocument;
  expect(canvasDefinition(updated).nodes.decide).toMatchObject({
    inputs: { reference: "request_id" },
    outputs: { message: "result" },
    authorization: { permission: "process.review" },
    confirmation_required: true,
    failure: "failed",
    routing: {
      output: "next_node",
      targets: { accepted: "accepted", review: "review" },
    },
  });
  expect(updated.capabilities).toBe(original.capabilities);
});

it("does not allow visual controls to weaken mandatory capability confirmation", () => {
  const original = fixture("api-directed-process.mock");
  const capabilities = parseJson(original.capabilities) as {
    policy: { confirmation_required: boolean };
  }[];
  capabilities[0]!.policy.confirmation_required = true;
  const guarded = editCanvas(
    { ...original, capabilities: canonicalJson(capabilities, false) },
    (definition) => {
      const node = definition.nodes.decide!;
      if (node.type === "action") node.confirmation_required = true;
    },
  );
  render(
    <CanvasStepEditor
      document={guarded}
      id="decide"
      onApply={() => {}}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  expect(
    screen.getByRole("checkbox", { name: "Require confirmation" }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: "Require confirmation" }),
  ).toBeDisabled();
});

it("selects end-screen variables and preserves exact integer decision values", () => {
  const original = editCanvas(
    fixture("api-directed-process.mock"),
    (definition) => {
      definition.variables.counter = {
        type: "integer",
        minimum: 0,
        maximum: 9223372036854775807n,
        sensitivity: "internal",
        persistence: "conversation",
      };
      definition.nodes.check = {
        type: "decision",
        cases: [
          {
            variable: "counter",
            operator: "equals",
            value: 0,
            target: "accepted",
          },
        ],
        default: "failed",
      };
    },
  );
  const apply = vi.fn();
  const view = render(
    <CanvasStepEditor
      document={original}
      id="check"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Equals"), {
    target: { value: "9007199254740993" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(canvasDefinition(apply.mock.calls[0]![0]).nodes.check).toMatchObject({
    cases: [{ value: 9007199254740993n }],
  });
  view.unmount();
  render(
    <CanvasStepEditor
      document={original}
      id="accepted"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "message" }));
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(
    canvasDefinition(apply.mock.calls[1]![0]).nodes.accepted,
  ).toMatchObject({
    display: ["message"],
  });
});

it("stages both list routes without offering authored choices and preserves schema, navigation and positions", () => {
  const source = listFixture();
  const original = {
    ...source,
    canvas: { ...source.canvas, positions: { currency: { x: 123, y: 456 } } },
  };
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="currency"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  expect(
    screen.queryByRole("button", { name: "Add choice" }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Item selected"), {
    target: { value: "domain" },
  });
  fireEvent.change(screen.getByLabelText("Empty list"), {
    target: { value: "welcome" },
  });
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  fireEvent.click(screen.getByText("Navigation for this step"));
  fireEvent.click(screen.getByRole("checkbox", { name: "99 · Goodbye" }));
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  const changed = canvasDefinition(apply.mock.calls[0]![0]);
  expect(changed.schema_version).toBe("1.3");
  expect(changed.navigation).toEqual(canvasDefinition(original).navigation);
  expect(changed.nodes.currency).toMatchObject({
    choices: [],
    list: { target: "domain", empty_target: "welcome" },
    navigation: { goodbye: false },
  });
  expect(apply.mock.calls[0]![0].canvas.positions).toEqual(
    original.canvas.positions,
  );
});

it("retains schema 1.3 and shared navigation when applying an existing menu's choice assignments", () => {
  const original = editCanvas(listFixture(), (definition) => {
    definition.navigation.history_return = false;
  });
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="domain"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(apply).toHaveBeenCalledOnce();
  expect(canvasDefinition(apply.mock.calls[0]![0]).schema_version).toBe("1.3");
  expect(canvasDefinition(apply.mock.calls[0]![0]).navigation).toEqual(
    canvasDefinition(original).navigation,
  );
});

it("excludes array variables from decision options and chooses a scalar default even when the array is first", () => {
  const original = editCanvas(listFixture(), (definition) => {
    definition.variables = {
      items: definition.variables.items!,
      ...definition.variables,
    };
    definition.nodes.check = {
      type: "decision",
      cases: [],
      default: "goodbye",
    };
  });
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="check"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
  expect(
    within(screen.getByLabelText("Variable")).queryByRole("option", {
      name: "items",
    }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(apply).toHaveBeenCalledOnce();
  const node = canvasDefinition(apply.mock.calls[0]![0]).nodes.check;
  expect(node.type).toBe("decision");
  if (node.type !== "decision") throw new Error("Expected decision");
  expect(
    canvasDefinition(original).variables[node.cases[0]!.variable]!.type,
  ).not.toBe("array");
});

it.each(["1.2", "1.3"] as const)(
  "atomically stages an array output variable and mapping from schema %s without losing API routing or shared navigation",
  (version) => {
    const source = fixture("api-directed-process.mock");
    const capabilities = (parseJson(source.capabilities) as unknown[]).map(
      parseCapability,
    );
    capabilities[0]!.outputs.properties.items = {
      type: "array",
      items: { type: "string", maxLength: 40 },
      maxItems: 3,
    };
    const original = editCanvas(
      {
        ...source,
        capabilities: canonicalJson(capabilities, false),
      },
      (definition) => {
        definition.schema_version = version;
        definition.navigation.history_return = false;
      },
    );
    const apply = vi.fn();
    render(
      <CanvasStepEditor
        document={original}
        id="decide"
        onApply={apply}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
    fireEvent.click(screen.getByText("Output mappings"));
    fireEvent.click(
      screen.getByRole("button", { name: "Create output variable for items" }),
    );
    const variable = (
      screen.getByLabelText("API output items") as HTMLSelectElement
    ).value;
    expect(variable).toMatch(/^api_[a-f0-9]{32}$/);
    expect(apply).not.toHaveBeenCalled();
    expect(canvasDefinition(original).variables[variable]).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
    expect(apply).toHaveBeenCalledOnce();
    const changed = canvasDefinition(apply.mock.calls[0]![0]);
    expect(changed.schema_version).toBe("1.3");
    expect(changed.navigation).toEqual(canvasDefinition(original).navigation);
    expect(changed.variables[variable]).toMatchObject({
      type: "array",
      max_items: 3,
      items: { type: "string", maxLength: 40 },
    });
    expect(changed.nodes.decide).toMatchObject({
      outputs: { items: variable },
      routing: {
        output: "next_node",
        targets: { accepted: "accepted", review: "review" },
      },
    });
  },
);

it("keeps legacy scalar output creation available but requires explicit conversion before creating arrays", () => {
  const source = fixture("api-directed-process.mock");
  const capabilities = (parseJson(source.capabilities) as unknown[]).map(
    parseCapability,
  );
  capabilities[0]!.outputs.properties.items = {
    type: "array",
    items: { type: "string", maxLength: 40 },
    maxItems: 3,
  };
  const original = editCanvas(
    {
      ...source,
      capabilities: canonicalJson(capabilities, false),
    },
    (definition) => {
      definition.schema_version = "1.1";
      definition.navigation = { history_return: false };
      const node = definition.nodes.decide;
      if (node.type === "action") delete node.routing;
    },
  );
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={original}
      id="decide"
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Behaviour" }));
  fireEvent.click(screen.getByText("Output mappings"));
  expect(
    screen.queryByRole("button", { name: "Create output variable for items" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(
      "Activate shared variables in Settings before creating array output variables.",
    ),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Create output variable for message" }),
  );
  const variable = (
    screen.getByLabelText("API output message") as HTMLSelectElement
  ).value;
  expect(variable).toMatch(/^api_[a-f0-9]{32}$/);
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(apply).toHaveBeenCalledOnce();
  const changed = canvasDefinition(apply.mock.calls[0]![0]);
  expect(changed.schema_version).toBe("1.1");
  expect(changed.variables[variable]).toMatchObject({ type: "string" });
  expect(changed.nodes.decide).toMatchObject({
    outputs: { message: variable },
  });
  expect(changed.navigation).toEqual({ history_return: false });
});

it("asks before closing the step editor with unapplied edits", () => {
  const onClose = vi.fn();
  render(
    <CanvasStepEditor
      document={fixture()}
      id="currency"
      onApply={() => {}}
      onClose={onClose}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Step name"), {
    target: { value: "Choose a currency" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Close step editor" }));
  const confirmation = screen.getByRole("dialog", {
    name: "Discard unapplied changes?",
  });
  fireEvent.click(
    within(confirmation).getByRole("button", { name: "Keep editing" }),
  );
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Step name")).toHaveValue("Choose a currency");
  fireEvent.keyDown(screen.getByLabelText("Step name"), { key: "Escape" });
  fireEvent.click(
    within(
      screen.getByRole("dialog", { name: "Discard unapplied changes?" }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  expect(onClose).toHaveBeenCalledTimes(2);
});

it("asks before closing with invalid configuration JSON or unapplied routing", () => {
  const discard = () =>
    screen.queryByRole("dialog", { name: "Discard unapplied changes?" });
  const onClose = vi.fn();
  const json = render(
    <CanvasStepEditor
      document={fixture()}
      id="currency"
      onApply={() => {}}
      onClose={onClose}
    />,
  );
  fireEvent.change(screen.getByLabelText("Step configuration"), {
    target: { value: "{ not json" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(discard()).not.toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  json.unmount();
  render(
    <CanvasStepEditor
      document={fixture("api-directed-process.mock")}
      id="decide"
      onApply={() => {}}
      onClose={onClose}
    />,
  );
  fireEvent.change(screen.getByLabelText("Next step for accepted"), {
    target: { value: "review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(discard()).not.toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it("asks before closing with a typed but unset choice variable value", () => {
  const onClose = vi.fn();
  render(
    <CanvasStepEditor
      document={fixture()}
      id="currency"
      onApply={() => {}}
      onClose={onClose}
    />,
  );
  // A clean second choice must not clear the first choice's staged value.
  const first = within(screen.getByRole("group", { name: "Choice 1" }));
  fireEvent.click(first.getByText("Set variables on selection"));
  fireEvent.change(first.getByRole("combobox", { name: "Variable" }), {
    target: { value: "currency" },
  });
  fireEvent.change(first.getByRole("textbox", { name: "Value" }), {
    target: { value: "USD" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.getByRole("dialog", { name: "Discard unapplied changes?" }),
  ).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

it("closes every step type without asking when nothing was edited", () => {
  const documents = [
    fixture(),
    fixture("service-request.mock"),
    fixture("api-directed-process.mock"),
    changeCanvasStepType(fixture(), "currency", "decision"),
  ];
  const kinds = new Set<string>();
  for (const document of documents)
    for (const [id, node] of Object.entries(canvasDefinition(document).nodes)) {
      kinds.add(node.type);
      const onClose = vi.fn();
      const view = render(
        <CanvasStepEditor
          document={document}
          id={id}
          onApply={() => {}}
          onClose={onClose}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onClose, id).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByRole("dialog", { name: "Discard unapplied changes?" }),
      ).toBeNull();
      view.unmount();
    }
  expect([...kinds].sort()).toEqual([
    "action",
    "collect",
    "decision",
    "end",
    "menu",
  ]);
});
