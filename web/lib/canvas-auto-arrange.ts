import type { Edge, Node } from "@xyflow/react";
import type { ExperienceDefinition } from "@servinexa/contracts";
import { stepRoutes } from "./canvas-editing";
import {
  orderExperienceNodes,
  separateOverlappingNodes,
} from "./canvas-layout";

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
  // Match the clearance applied when a saved layout is reopened.
  return Object.fromEntries(
    separateOverlappingNodes(
      ordered.map((node) => ({ ...node, position: positions[node.id]! })),
    ).map(({ id, position }) => [id, position]),
  );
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
    if (source.id !== target.id && target.position.x >= source.position.x)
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

export type CanvasObstacle = {
  x: number;
  y: number;
  width: number;
  height: number;
};
type Point = { x: number; y: number };

export function canvasReturnPath(
  source: Point,
  target: Point,
  laneY: number,
  obstacles: CanvasObstacle[],
): Point[] {
  const stub = (point: Point, direction: 1 | -1) => {
    const gaps = obstacles
      .filter((box) => point.y > box.y && point.y < box.y + box.height)
      .map((box) =>
        direction === 1 ? box.x - point.x : point.x - box.x - box.width,
      )
      .filter((gap) => gap > 0);
    return {
      x: point.x + direction * Math.min(24, ...gaps.map((gap) => gap / 2)),
      y: point.y,
    };
  };
  const exit = stub(source, 1);
  const entrance = stub(target, -1);
  const leg = (start: Point, clearance = 12): Point[] | null => {
    const offset = clearance + 4;
    const xs = [
      ...new Set([
        exit.x,
        entrance.x,
        ...obstacles.flatMap((box) => [
          box.x - offset,
          box.x + box.width + offset,
        ]),
      ]),
    ].sort((a, b) => a - b);
    const ys = [
      ...new Set([
        source.y,
        target.y,
        laneY,
        ...obstacles.flatMap((box) => [
          box.y - offset,
          box.y + box.height + offset,
        ]),
      ]),
    ].sort((a, b) => a - b);
    const point = (index: number): Point => ({
      x: xs[index % xs.length],
      y: ys[Math.floor(index / xs.length)],
    });
    const clear = (a: Point, b: Point) =>
      obstacles.every((box) =>
        a.y === b.y
          ? a.y <= box.y - clearance ||
            a.y >= box.y + box.height + clearance ||
            Math.max(a.x, b.x) <= box.x - clearance ||
            Math.min(a.x, b.x) >= box.x + box.width + clearance
          : a.x <= box.x - clearance ||
            a.x >= box.x + box.width + clearance ||
            Math.max(a.y, b.y) <= box.y - clearance ||
            Math.min(a.y, b.y) >= box.y + box.height + clearance,
      );
    const first = ys.indexOf(start.y) * xs.length + xs.indexOf(start.x);
    const costs = new Map<number, number>([[first, 0]]);
    const previous = new Map<number, number>();
    const heap: { index: number; cost: number; priority: number }[] = [];
    const push = (index: number, cost: number) => {
      const item = {
        index,
        cost,
        priority: cost + Math.abs(point(index).y - laneY),
      };
      let child = heap.length;
      heap.push(item);
      while (child > 0) {
        const parent = Math.floor((child - 1) / 2);
        if (heap[parent].priority <= item.priority) break;
        heap[child] = heap[parent];
        child = parent;
      }
      heap[child] = item;
    };
    const pop = () => {
      const first = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        let parent = 0;
        while (parent * 2 + 1 < heap.length) {
          let child = parent * 2 + 1;
          if (
            child + 1 < heap.length &&
            heap[child + 1].priority < heap[child].priority
          )
            child++;
          if (heap[child].priority >= last.priority) break;
          heap[parent] = heap[child];
          parent = child;
        }
        heap[parent] = last;
      }
      return first;
    };
    push(first, 0);
    while (heap.length) {
      const current = pop();
      if (current.cost !== costs.get(current.index)) continue;
      const a = point(current.index);
      if (a.y === laneY) {
        const path = [a];
        let index = current.index;
        while (previous.has(index)) {
          index = previous.get(index)!;
          path.unshift(point(index));
        }
        return path;
      }
      const x = current.index % xs.length;
      const y = Math.floor(current.index / xs.length);
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        if (
          x + dx < 0 ||
          x + dx >= xs.length ||
          y + dy < 0 ||
          y + dy >= ys.length
        )
          continue;
        const next = (y + dy) * xs.length + x + dx;
        const b = point(next);
        if (!clear(a, b)) continue;
        const cost = current.cost + Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        if (cost >= (costs.get(next) ?? Infinity)) continue;
        costs.set(next, cost);
        previous.set(next, current.index);
        push(next, cost);
      }
    }
    return clearance ? leg(start, clearance === 12 ? 4 : 0) : null;
  };
  const out = leg(exit);
  const incoming = leg(entrance);
  if (!out || !incoming) return [];
  const path = [source, ...out, ...incoming.reverse(), target].filter(
    (point, index, points) =>
      !index ||
      point.x !== points[index - 1].x ||
      point.y !== points[index - 1].y,
  );
  return path.filter((point, index) => {
    const before = path[index - 1],
      after = path[index + 1];
    return (
      !before ||
      !after ||
      !(
        (before.x === point.x &&
          after.x === point.x &&
          (point.y - before.y) * (after.y - point.y) >= 0) ||
        (before.y === point.y &&
          after.y === point.y &&
          (point.x - before.x) * (after.x - point.x) >= 0)
      )
    );
  });
}
