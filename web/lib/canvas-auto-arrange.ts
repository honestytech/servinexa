import type { Edge, Node } from "@xyflow/react";
import type { ExperienceDefinition } from "@servinexa/contracts";
import { stepRoutes } from "./canvas-editing";
import { orderExperienceNodes } from "./canvas-layout";

export async function arrangeExperienceNodes(
  definition: Pick<ExperienceDefinition, "entry" | "nodes">,
  nodes: Node[],
  connectors: ReadonlyMap<string, string> = new Map(),
) {
  if (!nodes.length) return {};
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const visualId = (id: string) => connectors.get(id) ?? id;
  const entry = visualId(definition.entry);
  const failures = new Map<string, number>();
  for (const node of Object.values(definition.nodes))
    if (node.type === "action")
      failures.set(
        visualId(node.failure),
        (failures.get(visualId(node.failure)) ?? 0) + 1,
      );
  const mainTargets = new Set(
    Object.values(definition.nodes).flatMap((node) =>
      stepRoutes(node).flatMap((route) =>
        route.target &&
        route.key !== "failure" &&
        !(node.type === "decision" && route.key === "default")
          ? [visualId(route.target)]
          : [],
      ),
    ),
  );
  const sharedErrors = new Set(
    [...failures]
      .filter(
        ([id, count]) =>
          count > 1 && id !== entry && byId.has(id) && !mainTargets.has(id),
      )
      .map(([id]) => id),
  );
  const ordered = [
    ...new Set(orderExperienceNodes(definition).map(({ id }) => visualId(id))),
  ]
    .map((id) => byId.get(id))
    .filter((node): node is Node => !!node);
  const children = ordered
    .filter((node) => !sharedErrors.has(node.id))
    .map((node) => ({
      id: node.id,
      width: node.measured?.width || node.width || 256,
      height: node.measured?.height || node.height || 192,
      ...(node.id === entry
        ? { layoutOptions: { "elk.layered.layering.layerConstraint": "FIRST" } }
        : {}),
    }));
  const included = new Set(children.map((node) => node.id));
  const links = new Map<string, { source: string; target: string }>();
  for (const [id, node] of Object.entries(definition.nodes))
    for (const route of stepRoutes(node))
      if (
        included.has(visualId(id)) &&
        route.key !== "failure" &&
        route.target &&
        included.has(visualId(route.target)) &&
        visualId(id) !== visualId(route.target)
      )
        links.set(JSON.stringify([visualId(id), visualId(route.target)]), {
          source: visualId(id),
          target: visualId(route.target),
        });
  const engine = new ELK();
  const result = await engine.layout({
    id: "canvas",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.randomSeed": "1",
      "elk.spacing.nodeNode": "72",
      "elk.spacing.componentComponent": "96",
      "elk.layered.spacing.nodeNodeBetweenLayers": "160",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.cycleBreaking.strategy": "DEPTH_FIRST",
    },
    children,
    edges: [...links.values()].map(({ source, target }, index) => ({
      id: `route_${index}`,
      sources: [source],
      targets: [target],
    })),
  });
  const positions: Record<string, { x: number; y: number }> = {};
  for (const node of result.children ?? []) {
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y))
      throw new Error("Canvas layout has no position");
    positions[node.id] = { x: Math.round(node.x!), y: Math.round(node.y!) };
  }
  const right = Math.max(
    0,
    ...children.map((node) => positions[node.id]!.x + node.width),
  );
  let errorY = 24;
  for (const node of ordered.filter((node) => sharedErrors.has(node.id))) {
    positions[node.id] = { x: right + 192, y: errorY };
    errorY += (node.measured?.height || node.height || 192) + 72;
  }
  return positions;
}

export function canvasReturnLanes(
  nodes: Node[],
  edges: Pick<Edge, "id" | "source" | "target">[],
) {
  const lanes = new Map<string, number>();
  if (!nodes.length) return lanes;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const top = Math.min(...nodes.map((node) => node.position.y));
  const bottom = Math.max(
    ...nodes.map(
      (node) => node.position.y + (node.measured?.height || node.height || 192),
    ),
  );
  let above = 0;
  let below = 0;
  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) continue;
    if (
      target.position.x >
      source.position.x + (source.measured?.width || source.width || 256)
    )
      continue;
    const middle =
      source.position.y +
      (source.measured?.height || source.height || 192) / 2 +
      target.position.y +
      (target.measured?.height || target.height || 192) / 2;
    lanes.set(
      edge.id,
      middle < top + bottom
        ? top - 64 - above++ * 24
        : bottom + 64 + below++ * 24,
    );
  }
  return lanes;
}
