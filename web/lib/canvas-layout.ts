import type { Node } from "@xyflow/react";
import type { ExperienceDefinition } from "@servinexa/contracts";

export function orderExperienceNodes(
  definition: Pick<ExperienceDefinition, "entry" | "nodes">,
) {
  const depths = new Map([[definition.entry, 0]]);
  const pending = [definition.entry];
  for (const id of pending) {
    const node = definition.nodes[id]!;
    let targets: string[] = [];
    switch (node.type) {
      case "menu":
        targets = node.list
          ? [node.list.target, node.list.empty_target]
          : node.choices.flatMap((choice) =>
              choice.enabled !== false && choice.target ? [choice.target] : [],
            );
        break;
      case "collect":
        targets = [node.next];
        break;
      case "decision":
        targets = [...node.cases.map((item) => item.target), node.default];
        break;
      case "action":
        targets = [
          ...(node.routing
            ? Object.values(node.routing.targets)
            : [node.success]),
          node.failure,
        ];
        break;
    }
    for (const target of targets) {
      if (!depths.has(target) && Object.hasOwn(definition.nodes, target)) {
        depths.set(target, depths.get(id)! + 1);
        pending.push(target);
      }
    }
  }
  const detachedDepth = Math.max(...depths.values()) + 1;
  for (const id of Object.keys(definition.nodes)) {
    if (!depths.has(id)) depths.set(id, detachedDepth);
  }
  return [...depths].map(([id, depth]) => ({ id, depth }));
}

export function separateOverlappingNodes<T extends Node>(nodes: T[]): T[] {
  const placed: T[] = [];
  let changed = false;
  for (const node of nodes) {
    const width = node.measured?.width || node.width || 256;
    const height = node.measured?.height || node.height || 192;
    let y = node.position.y;
    const obstacles = placed
      .filter(
        (other) =>
          node.position.x <
            other.position.x +
              (other.measured?.width || other.width || 256) +
              32 && node.position.x + width + 32 > other.position.x,
      )
      .sort((a, b) => a.position.y - b.position.y);
    for (const other of obstacles) {
      if (y + height + 32 <= other.position.y) break;
      const bottom =
        other.position.y + (other.measured?.height || other.height || 192) + 32;
      if (y < bottom) y = bottom;
    }
    if (y === node.position.y) placed.push(node);
    else {
      changed = true;
      placed.push({ ...node, position: { ...node.position, y } });
    }
  }
  return changed ? placed : nodes;
}
