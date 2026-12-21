import {
  parseCapability,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import type { Edge, Node } from "@xyflow/react";
import type { ExperienceDefinition } from "@servinexa/contracts";
import { canvasDefinition } from "./canvas-editing";
import { orderExperienceNodes } from "./canvas-layout";

type Point = { x: number; y: number };
export type ApiConnector = {
  id: string;
  name: string;
  calls: { id: string; operation: string; height: number }[];
  position: Point;
  headerHeight: number;
  ready: boolean;
  width: number;
  height: number;
};

const headerHeight = 88;
export function apiCallPosition(
  index: number,
  connector?: Pick<ApiConnector, "calls" | "headerHeight">,
): Point {
  return {
    x: 16,
    y: connector
      ? connector.headerHeight +
        connector.calls
          .slice(0, index)
          .reduce((sum, call) => sum + call.height + 8, 0)
      : headerHeight + index * 120,
  };
}

export function canvasApiConnectors(
  document: ExperienceDocument,
  nodes: Node[],
  options: {
    heights?: Readonly<Record<string, number>>;
    previous?: { connectors: ApiConnector[]; positions: Record<string, Point> };
  } = {},
): ApiConnector[] {
  const definition = canvasDefinition(document);
  const capabilities = (parseJson(document.capabilities) as unknown[]).map(
    parseCapability,
  );
  const groups = new Map<
    string,
    { name: string; calls: ApiConnector["calls"] }
  >();
  const available = new Set(nodes.map((node) => node.id));
  for (const { id } of orderExperienceNodes(definition)) {
    const step = definition.nodes[id]!;
    if (step.type !== "action" || !available.has(id)) continue;
    const ref = definition.capability_refs[step.capability];
    const capability = capabilities.find(
      (cap) => cap.id === ref?.id && cap.contract_version === ref.version,
    );
    if (!capability) continue;
    const execution = capability.execution;
    let key: string;
    let name: string;
    if (execution.kind === "generic_operation") {
      const namespace = execution.operation_id
        .split(".")
        .slice(0, -1)
        .join(".");
      if (!namespace) continue;
      key = JSON.stringify([
        "operation",
        namespace,
        execution.operation_version,
      ]);
      name = namespace;
    } else {
      const connection =
        document.api_connections?.[
          `${capability.id}:${capability.contract_version}`
        ];
      // Only identical deployment bindings may share an HTTP connector.
      key = JSON.stringify([
        "http",
        execution.integration_revision,
        connection ?? null,
      ]);
      name = execution.integration_revision;
    }
    const group = groups.get(key) ?? { name, calls: [] };
    group.calls.push({
      id,
      operation: capability.id,
      height: options.heights?.[id] ?? (id === definition.entry ? 136 : 112),
    });
    groups.set(key, group);
  }
  const shared = [...groups].filter(([, group]) => group.calls.length > 1);
  const members = new Set(
    shared.flatMap(([, group]) => group.calls.map((call) => call.id)),
  );
  const ordinary = nodes.filter((node) => !members.has(node.id));
  const right = Math.max(
    0,
    ...ordinary.map(
      (node) => node.position.x + (node.measured?.width || node.width || 256),
    ),
  );
  const top = Math.min(50, ...ordinary.map((node) => node.position.y));
  const ready = ordinary.every(
    (node) => node.measured?.width && node.measured?.height,
  );
  return shared.map(([key, group], index) => {
    let id = `$api:${key}`;
    while (available.has(id)) id += ":";
    available.add(id);
    const height = options.heights?.[id] ?? headerHeight;
    const previous = options.previous?.connectors.find(
      (connector) => connector.id === id,
    );
    const surviving =
      previous?.calls.filter((call) =>
        group.calls.some((next) => next.id === call.id),
      ) ?? [];
    const unchanged =
      surviving.length > 0 &&
      surviving.every((call) => {
        const before = options.previous!.positions[call.id];
        const after = document.canvas.positions[call.id];
        return before?.x === after?.x && before?.y === after?.y;
      });
    const columns = new Map<number, Point[]>();
    for (const call of group.calls) {
      const point = document.canvas.positions[call.id];
      if (point) {
        const x = Math.round(point.x * 1000000) / 1000000;
        columns.set(x, [...(columns.get(x) ?? []), point]);
      }
    }
    const points =
      [...columns.values()]
        .sort((a, b) => b.length - a.length)[0]
        ?.sort((a, b) => a.y - b.y) ?? [];
    const aligned =
      points.length > group.calls.length / 2 &&
      points.length > 1 &&
      (points.length === group.calls.length ||
        points.some(
          (point, index) => index > 0 && point.y - points[index - 1].y <= 224,
        ));
    return {
      id,
      ...group,
      position:
        unchanged && previous!.ready && previous!.headerHeight === height
          ? previous!.position
          : aligned
            ? { x: points[0].x - 16, y: points[0].y - height }
            : { x: right + 192 + index * 480, y: top },
      headerHeight: height,
      ready,
      width: 336,
      height:
        height +
        group.calls.reduce((sum, call) => sum + call.height + 8, 0) +
        8,
    };
  });
}

export function absoluteCanvasNodes<T extends Node>(nodes: T[]): T[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.map((node) => {
    const parent = node.parentId && byId.get(node.parentId);
    return parent
      ? {
          ...node,
          position: {
            x: parent.position.x + node.position.x,
            y: parent.position.y + node.position.y,
          },
        }
      : node;
  });
}

export function realApiLayoutPositions(
  positions: Record<string, Point>,
  connectors: ApiConnector[],
): Record<string, Point> {
  const result = { ...positions };
  for (const connector of connectors) {
    const position = result[connector.id];
    delete result[connector.id];
    if (!position) continue;
    connector.calls.forEach((call, index) => {
      const offset = apiCallPosition(index, connector);
      result[call.id] = { x: position.x + offset.x, y: position.y + offset.y };
    });
  }
  return result;
}

export type ApiLinkVisibility = "selected" | "all" | "hidden";

export function apiFlowConnections(
  definition: Pick<ExperienceDefinition, "entry" | "nodes">,
  edges: Edge[],
  members: ReadonlyMap<string, string>,
  selected: string | readonly string[],
  inspected: string | null,
  visibility: ApiLinkVisibility,
): Edge[] {
  if (!members.size || visibility === "all") return edges;
  const selectedIds = new Set(
    typeof selected === "string" ? [selected] : selected,
  );
  const result = edges.map((edge) => ({
    ...edge,
    hidden:
      edge.hidden ||
      ((members.has(edge.source) || members.has(edge.target)) &&
        (visibility === "hidden" ||
          !(
            selectedIds.has(edge.source) ||
            selectedIds.has(edge.target) ||
            edge.selected ||
            edge.id === inspected
          ))),
  }));
  const outgoing = new Map<string, Edge[]>();
  for (const edge of edges)
    if (!edge.data?.failure && definition.nodes[edge.target])
      outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  const incoming = edges.filter(
    (edge) =>
      !edge.data?.failure &&
      !members.has(edge.source) &&
      members.has(edge.target),
  );
  const entry = edges.find(
    (edge) => edge.source === definition.entry && !edge.data?.failure,
  );
  if (entry && members.has(definition.entry))
    incoming.push({
      ...entry,
      id: `$api-entry:${definition.entry}`,
      source: members.get(definition.entry)!,
      sourceHandle: "continuation",
      target: definition.entry,
      label: "",
    });
  for (const edge of incoming) {
    type Continuation = {
      calls: Set<string>;
      path: Set<string>;
      labels: Set<string>;
    };
    const states = new Map<string, Continuation>([
      [edge.target, { calls: new Set(), path: new Set(), labels: new Set() }],
    ]);
    const terminals = new Map<
      string,
      { edge: Edge; continuation: Continuation }
    >();
    const pending = [edge.target];
    for (let index = 0; index < pending.length; index++) {
      const id = pending[index];
      const current = states.get(id)!;
      for (const next of outgoing.get(id) ?? []) {
        const grouped = members.has(next.target);
        const previous = grouped
          ? states.get(next.target)
          : terminals.get(next.id)?.continuation;
        const continuation: Continuation = {
          calls: new Set([...(previous?.calls ?? []), ...current.calls, id]),
          path: new Set([...(previous?.path ?? []), ...current.path, next.id]),
          labels: new Set([
            ...(previous?.labels ?? []),
            ...current.labels,
            ...((outgoing.get(id)?.length ?? 0) > 1
              ? [String(next.label ?? "")]
              : []),
          ]),
        };
        if (
          previous &&
          continuation.calls.size === previous.calls.size &&
          continuation.path.size === previous.path.size &&
          continuation.labels.size === previous.labels.size
        )
          continue;
        if (grouped) {
          states.set(next.target, continuation);
          pending.push(next.target);
        } else terminals.set(next.id, { edge: next, continuation });
      }
    }
    for (const { edge: terminal, continuation } of terminals.values()) {
      const calls = [...continuation.calls];
      const showApiLabel =
        visibility === "selected" &&
        (selectedIds.has(edge.source) ||
          calls.some((id) => selectedIds.has(id)));
      result.push({
        ...edge,
        id: `$api-route:${JSON.stringify([edge.id, [...continuation.path].sort(), terminal.id])}`,
        target: terminal.target,
        label: [edge.label, ...continuation.labels].filter(Boolean).join(" · "),
        hidden: false,
        data: {
          apiCalls: calls,
          apiRoutes: [...continuation.path],
          incoming: edge.id,
          showApiLabel,
        },
        type: showApiLabel ? "apiHandoff" : "experience",
        className: `canonical-forward-edge canonical-api-flow-edge${showApiLabel ? " canonical-api-handoff-edge" : ""}`,
        selected: false,
        selectable: false,
        focusable: false,
        deletable: false,
        reconnectable: false,
      });
    }
  }
  return result;
}
