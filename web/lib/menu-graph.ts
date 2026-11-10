import { MarkerType, type Edge, type Node } from "@xyflow/react";
import {
  hasAutomaticReturn,
  resourceLabels,
  resolveText,
  type Choice,
  type MenuConfig,
} from "./menu";

export type GraphNode = Node<
  {
    name: string;
    title: string;
    entry: boolean;
    terminal: boolean;
    unreachable: boolean;
    choices: Choice[];
    variables: Record<string, string>;
    column: number;
    row: number;
    automaticReturn: boolean;
    returnLabel: string;
  },
  "menu"
>;

type Route = {
  source: string;
  target: string;
  input: string;
  description: string;
  kind: "forward" | "return" | "conditional" | "error";
};

export function positionMenuNodes(nodes: GraphNode[]): GraphNode[] {
  const width = Math.max(
    256,
    ...nodes.map((node) => node.measured?.width || 0),
  );
  const height = Math.max(
    192,
    ...nodes.map((node) => node.measured?.height || 0),
  );
  const rows = new Map<number, number>();
  for (const node of nodes)
    rows.set(
      node.data.column,
      Math.max(rows.get(node.data.column) || 0, node.data.row + 1),
    );
  const maximumRows = Math.max(1, ...rows.values());
  return nodes.map((node) => ({
    ...node,
    position: {
      x: node.data.column * (width + 96),
      y:
        (node.data.row +
          (maximumRows - (rows.get(node.data.column) || 1)) / 2) *
        (height + 72),
    },
  }));
}

export function buildMenuGraph(
  menu: MenuConfig,
  unnamedLabel = "Unnamed node",
  unnamedActionLabel = "Unnamed action",
) {
  const names = resourceLabels(menu.nodes, unnamedLabel);
  const actionNames = resourceLabels(menu.actions || {}, unnamedActionLabel);
  const routes: Route[] = [];
  for (const [source, node] of Object.entries(menu.nodes)) {
    for (const choice of node.choices) {
      if (!choice.enabled) continue;
      const description = `${choice.input}: ${resolveText(choice.label, menu.variables)}`;
      if (choice.target)
        routes.push({
          source,
          target: choice.target,
          input: choice.input,
          description,
          kind: "forward",
        });
      for (const branch of choice.branches || [])
        routes.push({
          source,
          target: branch.target,
          input: choice.input,
          description: `${description}; ${branch.variable} = ${JSON.stringify(branch.equals)}`,
          kind: "conditional",
        });
    }
    const actions = new Set([
      ...(node.on_enter || []),
      ...node.choices
        .filter((choice) => choice.enabled)
        .flatMap((choice) => choice.actions || []),
    ]);
    for (const id of actions) {
      const action = menu.actions?.[id];
      if (action?.on_error_target)
        routes.push({
          source,
          target: action.on_error_target,
          input: "Error",
          description: `${actionNames[id]}: action error`,
          kind: "error",
        });
    }
  }
  const validRoutes = routes.filter((route) =>
    Object.hasOwn(menu.nodes, route.target),
  );
  const depth = new Map<string, number>();
  const queue: string[] = [];
  if (Object.hasOwn(menu.nodes, menu.start)) {
    depth.set(menu.start, 0);
    queue.push(menu.start);
  }
  for (let i = 0; i < queue.length; i++) {
    for (const route of validRoutes.filter(
      (route) => route.source === queue[i],
    )) {
      if (!depth.has(route.target)) {
        depth.set(route.target, depth.get(queue[i])! + 1);
        queue.push(route.target);
      }
    }
  }
  const unreachableColumn = Math.max(0, ...depth.values()) + 1;
  const rows = new Map<number, number>();
  const nodes = positionMenuNodes(
    Object.entries(menu.nodes).map(([id, node]) => {
      const name = names[id];
      const column = depth.get(id) ?? unreachableColumn;
      const row = rows.get(column) || 0;
      rows.set(column, row + 1);
      return {
        id,
        type: "menu",
        ariaLabel: name,
        position: { x: 0, y: 0 },
        data: {
          name,
          title: node.title,
          entry: id === menu.start,
          terminal: node.end_of_session,
          unreachable: !depth.has(id),
          choices: node.choices,
          variables: menu.variables,
          column,
          row,
          automaticReturn: hasAutomaticReturn(menu, id),
          returnLabel: menu.return_label ?? "Return",
        },
      };
    }),
  );
  const groups = new Map<string, { routes: Route[]; returning: boolean }>();
  for (const route of validRoutes) {
    const returning =
      route.source === route.target ||
      (!menu.nodes[route.target].end_of_session &&
        (depth.get(route.target) ?? unreachableColumn) <
          (depth.get(route.source) ?? unreachableColumn));
    if (route.kind === "forward" && returning) route.kind = "return";
    const key = JSON.stringify([route.source, route.target, route.kind]);
    const group = groups.get(key) || { routes: [], returning };
    group.routes.push(route);
    groups.set(key, group);
  }
  const edges: Edge[] = Array.from(groups, ([id, group]) => {
    const route = group.routes[0];
    const inputs = [...new Set(group.routes.map((item) => item.input))].join(
      ", ",
    );
    const color =
      route.kind === "error"
        ? "#945000"
        : route.kind === "conditional"
          ? "#23735c"
          : route.kind === "return"
            ? "#536174"
            : "#5142b9";
    return {
      id,
      source: route.source,
      target: route.target,
      sourceHandle: group.returning ? "return-out" : "out",
      targetHandle: group.returning ? "return-in" : "in",
      label:
        route.kind === "conditional"
          ? `${inputs} · condition`
          : route.kind === "return"
            ? `${inputs} · return`
            : inputs,
      ariaLabel: `${names[route.source]} to ${names[route.target]}, ${route.kind}: ${group.routes.map((item) => item.description).join("; ")}`,
      type: group.returning ? "menuReturn" : "default",
      className: `menu-route route-${route.kind}`,
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
    };
  });
  const layoutKey = JSON.stringify([
    nodes.map((node) => [node.id, node.data.column, node.data.row]),
    edges.map((edge) => [edge.source, edge.target, edge.className]),
  ]);
  return { nodes, edges, layoutKey };
}
