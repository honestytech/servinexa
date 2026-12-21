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
  calls: { id: string; operation: string }[];
  position: Point;
  width: number;
  height: number;
};

const rowHeight = 104;
const headerHeight = 88;
export function apiCallPosition(index: number): Point {
  return { x: 16, y: headerHeight + index * rowHeight };
}

export function canvasApiConnectors(
  document: ExperienceDocument,
  nodes: Node[],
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
    group.calls.push({ id, operation: capability.id });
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
  return shared.map(([key, group], index) => {
    let id = `$api:${key}`;
    while (available.has(id)) id += ":";
    available.add(id);
    const points = group.calls.map(
      (call) => document.canvas.positions[call.id],
    );
    const first = points[0];
    const aligned =
      first &&
      points.every(
        (point, index) =>
          point &&
          point.x === first.x &&
          Math.abs(point.y - first.y - index * rowHeight) < 0.000001,
      );
    return {
      id,
      ...group,
      position: aligned
        ? { x: first.x - 16, y: first.y - headerHeight }
        : { x: right + 192 + index * 480, y: top },
      width: 336,
      height: headerHeight + group.calls.length * rowHeight + 8,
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
      const offset = apiCallPosition(index);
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
            (selectedIds.size > 0 && edge.id === inspected)
          ))),
  }));
  const outgoing = new Map<string, Edge[]>();
  for (const edge of edges)
    if (!edge.data?.failure && definition.nodes[edge.target])
      outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  for (const edge of edges) {
    if (
      edge.data?.failure ||
      members.has(edge.source) ||
      !members.has(edge.target)
    )
      continue;
    const pending = [
      {
        target: edge.target,
        calls: [] as string[],
        path: [] as string[],
        labels: [] as string[],
      },
    ];
    const visited = new Set<string>();
    for (const continuation of pending) {
      if (members.has(continuation.target)) {
        if (visited.has(continuation.target)) continue;
        visited.add(continuation.target);
        for (const next of outgoing.get(continuation.target) ?? [])
          pending.push({
            target: next.target,
            calls: [...continuation.calls, continuation.target],
            path: [...continuation.path, next.id],
            labels:
              (outgoing.get(continuation.target)?.length ?? 0) > 1
                ? [...continuation.labels, String(next.label ?? "")]
                : continuation.labels,
          });
        continue;
      }
      const showApiLabel =
        visibility === "selected" &&
        (selectedIds.has(edge.source) ||
          continuation.calls.some((id) => selectedIds.has(id)));
      result.push({
        ...edge,
        id: `$api-route:${JSON.stringify([edge.id, continuation.path.at(-1)])}`,
        target: continuation.target,
        label: [edge.label, ...continuation.labels].filter(Boolean).join(" · "),
        hidden: false,
        data: { apiCalls: continuation.calls, incoming: edge.id, showApiLabel },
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
