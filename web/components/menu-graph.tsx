"use client";

import { useLocale } from "../lib/i18n";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  BaseEdge,
  useNodesInitialized,
  useReactFlow,
  useNodesState,
  useViewport,
  type NodeProps,
  type NodeChange,
  type EdgeProps,
  type OnSelectionChangeParams,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Flag,
  Check,
  CircleDot,
  ChevronDown,
  ChevronUp,
  Network,
  Focus,
  RotateCcw,
  Eye,
  EyeOff,
  ZoomIn,
  ZoomOut,
  Scan,
  GripVertical,
} from "lucide-react";
import { Badge, Button } from "./ui";
import { resolveText, type MenuConfig } from "../lib/menu";
import {
  buildMenuGraph,
  positionMenuNodes,
  type GraphNode,
} from "../lib/menu-graph";
import { TemplateText } from "./template-text";
import { separateOverlappingNodes } from "../lib/canvas-layout";

function MenuCard({ data, selected }: NodeProps<GraphNode>) {
  const { t: ui } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const choicesId = useId();
  const visibleChoices = expanded ? data.choices : data.choices.slice(0, 3);
  const expandLabel = expanded
    ? ui("Show fewer choices")
    : ui("Show {0} more choices", { 0: data.choices.length - 3 });
  const enabled = data.choices.filter((choice) => choice.enabled).length;
  const scrollKeys = (event: React.KeyboardEvent) => {
    if (
      [
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
        "PageUp",
        "PageDown",
        " ",
      ].includes(event.key)
    )
      event.stopPropagation();
  };
  return (
    <div className={`flow-card ${selected ? "selected" : ""}`}>
      <Handle id="in" type="target" position={Position.Left} />
      <Handle id="return-in" type="target" position={Position.Left} />
      <div className="flow-meta">
        <GripVertical size={16} aria-hidden="true" />
        <strong className="flow-name" title={data.name}>
          {data.name}
        </strong>
        <Badge
          className="flow-kind"
          aria-label={
            data.entry
              ? ui("Entry menu")
              : data.terminal
                ? ui("Terminal menu")
                : ui("Menu")
          }
          title={data.entry ? ui("ENTRY") : undefined}
          icon={
            <span aria-hidden="true">
              {data.entry ? (
                <Flag size={13} />
              ) : data.terminal ? (
                <Check size={13} />
              ) : (
                <CircleDot size={13} />
              )}
            </span>
          }
        >
          {data.terminal ? ui("TERMINAL") : ui("MENU")}
        </Badge>
      </div>
      {data.unreachable && (
        <span className="muted small">{ui(" · UNREACHABLE")}</span>
      )}
      <div className="flow-title nodrag" aria-label={ui("Menu text")}>
        <TemplateText text={data.title} variables={data.variables} />
      </div>
      <ul
        id={choicesId}
        className="flow-routes nodrag"
        aria-label={ui("Menu choices")}
      >
        {visibleChoices.map((choice, index) => (
          <li key={index} className={choice.enabled ? "" : "unsupported-route"}>
            <strong>{choice.input}</strong>
            <span title={resolveText(choice.label, data.variables)}>
              <TemplateText text={choice.label} variables={data.variables} />
            </span>
            {!choice.enabled && <small>{ui("Unsupported")}</small>}
          </li>
        ))}
        {data.automaticReturn && (
          <li>
            <strong>0</strong>
            <span title={ui("Returns to the previous visited menu")}>
              <TemplateText
                text={data.returnLabel}
                variables={data.variables}
              />
            </span>
            <small>{ui("History")}</small>
          </li>
        )}
      </ul>
      {data.choices.length > 3 && (
        <Button
          type="button"
          className="flow-expand nodrag nopan"
          icon={expanded ? <ChevronUp /> : <ChevronDown />}
          aria-controls={choicesId}
          aria-expanded={expanded}
          aria-label={ui("{0} for {1}", { 0: expandLabel, 1: data.name })}
          onKeyDown={scrollKeys}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((value) => !value);
          }}
        >
          {expandLabel}
        </Button>
      )}
      <div className="flow-foot">
        {data.terminal
          ? ui("Session ends here")
          : ui("{0} enabled · {1} unsupported", {
              0: enabled + Number(data.automaticReturn),
              1: data.choices.length - enabled,
            })}
      </div>
      <Handle id="out" type="source" position={Position.Right} />
      <Handle id="return-out" type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { menu: MenuCard };

function ReturnEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  label,
  data,
}: EdgeProps) {
  const lane = Number(data?.laneY) || Math.max(sourceY, targetY) + 180;
  const out = sourceX + 32,
    incoming = targetX - 32;
  const radius = Math.min(
    24,
    (lane - sourceY) / 2,
    (lane - targetY) / 2,
    Math.abs(out - incoming) / 2,
  );
  const direction = incoming < out ? -1 : 1;
  return (
    <BaseEdge
      id={id}
      path={`M ${sourceX} ${sourceY} H ${out - radius}
        Q ${out} ${sourceY} ${out} ${sourceY + radius}
        V ${lane - radius} Q ${out} ${lane} ${out + direction * radius} ${lane}
        H ${incoming - direction * radius}
        Q ${incoming} ${lane} ${incoming} ${lane - radius}
        V ${targetY + radius} Q ${incoming} ${targetY} ${incoming + radius} ${targetY}
        H ${targetX}`}
      markerEnd={markerEnd}
      label={label}
      labelX={(out + incoming) / 2}
      labelY={lane}
    />
  );
}
const edgeTypes = { menuReturn: ReturnEdge };

function GraphViewport({
  selected,
  layoutKey,
  resetCount,
  onReset,
  showReturns,
  hasReturns,
  onToggleReturns,
}: {
  selected: string;
  layoutKey: string;
  resetCount: number;
  onReset: () => void;
  showReturns: boolean;
  hasReturns: boolean;
  onToggleReturns: () => void;
}) {
  const { t: ui } = useLocale();
  const initialized = useNodesInitialized();
  const { fitBounds, getNodesBounds, getNodes, getEdges } =
    useReactFlow<GraphNode>();
  const [view, setView] = useState<"all" | "routes">("all");
  useEffect(() => {
    setView("all");
  }, [resetCount]);
  const selectedId = useRef(selected);
  useEffect(() => {
    selectedId.current = selected;
  }, [selected]);
  const show = useCallback(
    (mode: "all" | "routes") => {
      const ids = new Set([selectedId.current]);
      const edges = getEdges().filter(
        (edge) => mode === "all" || edge.source === selectedId.current,
      );
      if (mode === "routes") for (const edge of edges) ids.add(edge.target);
      const nodes = getNodes().filter(
        (node) => mode === "all" || ids.has(node.id),
      );
      if (!nodes.length) return;
      const bounds = getNodesBounds(nodes);
      const bottom = Math.max(
        bounds.y + bounds.height,
        ...edges.map((edge) => Number(edge.data?.laneY) || 0),
      );
      void fitBounds(
        {
          x: bounds.x - 40,
          y: bounds.y,
          width: bounds.width + 80,
          height: bottom - bounds.y + 20,
        },
        { padding: 0.15 },
      );
    },
    [fitBounds, getNodesBounds, getNodes, getEdges],
  );
  const focusedSelection = view === "routes" ? selected : "";
  useEffect(() => {
    if (!initialized) return;
    const frame = requestAnimationFrame(() => show(view));
    return () => cancelAnimationFrame(frame);
  }, [
    initialized,
    layoutKey,
    resetCount,
    focusedSelection,
    view,
    showReturns,
    show,
  ]);
  return (
    <div className="graph-tools">
      <div role="group" aria-label={ui("Canvas navigation views")}>
        <Button
          icon={<Network />}
          type="button"
          aria-pressed={view === "all"}
          onClick={() => {
            setView("all");
            show("all");
          }}
        >
          {ui("Show all menus")}
        </Button>
        <Button
          icon={<Focus />}
          type="button"
          aria-pressed={view === "routes"}
          onClick={() => {
            setView("routes");
            show("routes");
          }}
        >
          {ui("Focus selected routes")}
        </Button>
        {hasReturns && (
          <Button
            icon={showReturns ? <EyeOff /> : <Eye />}
            type="button"
            aria-pressed={showReturns}
            onClick={onToggleReturns}
          >
            {showReturns ? ui("Hide return arrows") : ui("Show return arrows")}
          </Button>
        )}
        <Button
          icon={<RotateCcw />}
          type="button"
          onClick={() => {
            setView("all");
            onReset();
          }}
        >
          {ui("Reset layout")}
        </Button>
      </div>
      <div className="graph-legend">
        <span className="legend-forward">{ui("Forward")}</span>
        {showReturns && <span className="legend-return">{ui("Return")}</span>}
        <span className="legend-conditional">{ui("Dashed: conditional")}</span>
        <span className="legend-error">{ui("Dotted: action error")}</span>
      </div>
    </div>
  );
}

type MenuGraphProps = {
  menu: MenuConfig;
  selected: string;
  onSelect: (id: string) => void;
  positions?: Record<string, { x: number; y: number }>;
  onPositions?: (positions: Record<string, { x: number; y: number }>) => void;
  editable?: boolean;
  label?: string;
};

export default function MenuGraph(props: MenuGraphProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvas {...props} />
    </ReactFlowProvider>
  );
}

function GraphCanvas({
  menu,
  selected,
  onSelect,
  positions,
  onPositions,
  editable = true,
  label,
}: MenuGraphProps) {
  const { t: ui, number: uiNumber } = useLocale();
  const { zoomIn, zoomOut } = useReactFlow();
  const { zoom } = useViewport();
  const unnamedLabel = ui("Unnamed node");
  const unnamedActionLabel = ui("Unnamed action");
  const graph = useMemo(
    () => buildMenuGraph(menu, unnamedLabel, unnamedActionLabel),
    [menu, unnamedLabel, unnamedActionLabel],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<GraphNode>(
    separateOverlappingNodes(
      graph.nodes.map((node) => ({
        ...node,
        position: positions?.[node.id] ?? node.position,
      })),
    ),
  );
  const [resetCount, setResetCount] = useState(0);
  const [showReturns, setShowReturns] = useState(false);
  const hasReturns = graph.edges.some(
    (edge) => edge.className === "menu-route route-return",
  );
  useEffect(() => {
    if (!hasReturns) setShowReturns(false);
  }, [hasReturns]);
  const layoutKey = useRef(graph.layoutKey);
  const previousPositions = useRef(positions);
  const emittedPositions = useRef<typeof positions>(undefined);
  const onSelectionChange = useCallback(
    ({ nodes: selectedNodes }: OnSelectionChangeParams<GraphNode>) => {
      if (selectedNodes[0]) onSelect(selectedNodes[0].id);
    },
    [onSelect],
  );
  useEffect(() => {
    const relayout = layoutKey.current !== graph.layoutKey;
    layoutKey.current = graph.layoutKey;
    const reload = previousPositions.current !== positions;
    previousPositions.current = positions;
    const repair = reload && positions !== emittedPositions.current;
    setNodes((items) => {
      const previous = new Map(items.map((item) => [item.id, item]));
      const updated = graph.nodes.map((item) => ({
        ...previous.get(item.id),
        ...item,
        position:
          !reload && !relayout && previous.has(item.id)
            ? previous.get(item.id)!.position
            : (positions?.[item.id] ?? item.position),
        selected: item.id === selected,
      }));
      return relayout || repair
        ? separateOverlappingNodes(
            relayout && !positions ? positionMenuNodes(updated) : updated,
          )
        : updated;
    });
    if (repair) setResetCount((count) => count + 1);
  }, [graph.nodes, graph.layoutKey, selected, setNodes, positions]);
  const changeNodes = useCallback(
    (changes: NodeChange<GraphNode>[]) => {
      onNodesChange(changes);
      if (changes.some((change) => change.type === "dimensions"))
        setNodes((items) =>
          separateOverlappingNodes(
            positions ? items : positionMenuNodes(items),
          ),
        );
      const moved = changes.filter(
        (change) =>
          change.type === "position" &&
          change.position &&
          change.dragging === undefined,
      );
      if (editable && onPositions && moved.length) {
        const next = Object.fromEntries(
          nodes.map((node) => [node.id, node.position]),
        );
        for (const change of moved)
          if (change.type === "position" && change.position)
            next[change.id] = change.position;
        emittedPositions.current = next;
        onPositions(next);
      }
    },
    [onNodesChange, setNodes, positions, onPositions, editable, nodes],
  );
  const edges = useMemo(() => {
    const bottom = Math.max(
      0,
      ...nodes.map((node) => node.position.y + (node.measured?.height || 192)),
    );
    let lane = 0;
    return graph.edges
      .filter(
        (edge) => showReturns || edge.className !== "menu-route route-return",
      )
      .map((edge) => {
        const source = nodes.find((node) => node.id === edge.source);
        return {
          ...edge,
          className: `${edge.className}${edge.source === selected || edge.target === selected ? " route-active" : ""}`,
          ...(edge.type === "menuReturn"
            ? {
                data: {
                  laneY:
                    edge.source === edge.target && source
                      ? source.position.y +
                        (source.measured?.height || 192) +
                        36
                      : bottom + 48 + lane++ * 24,
                },
              }
            : {}),
        };
      });
  }, [graph.edges, selected, nodes, showReturns]);
  return (
    <div
      className="graph-canvas"
      role="region"
      aria-label={label ?? ui("Live menu graph")}
    >
      <GraphViewport
        selected={selected}
        layoutKey={
          graph.layoutKey + JSON.stringify(nodes.map((node) => node.measured))
        }
        resetCount={resetCount}
        showReturns={showReturns && hasReturns}
        hasReturns={hasReturns}
        onToggleReturns={() => setShowReturns((value) => !value)}
        onReset={() => {
          setNodes((items) =>
            positionMenuNodes(items).map((item) => ({
              ...item,
              selected: item.id === selected,
            })),
          );
          setResetCount((count) => count + 1);
        }}
      />
      {menu.automatic_return && (
        <p className="muted small">
          {ui("0. {0} goes back to the previous screen.", {
            0: menu.return_label ?? "Return",
          })}
        </p>
      )}
      <div className="graph-viewport">
        <ReactFlow
          proOptions={{ hideAttribution: true }}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={changeNodes}
          onNodeDragStart={(_, node) => onSelect(node.id)}
          onNodeDragStop={(_, node, moved) => {
            if (!editable || !onPositions) return;
            const next = Object.fromEntries(
              nodes.map((item) => [item.id, item.position]),
            );
            for (const item of moved) next[item.id] = item.position;
            next[node.id] = node.position;
            emittedPositions.current = next;
            onPositions(next);
          }}
          onNodeClick={(_, node) => onSelect(node.id)}
          onSelectionChange={onSelectionChange}
          onNodeDoubleClick={(_, node) => onSelect(node.id)}
          nodesConnectable={false}
          nodesDraggable={editable}
          nodeDragThreshold={1}
          edgesReconnectable={false}
          fitView
          fitViewOptions={{ padding: 0.2, minZoom: 0.1, maxZoom: 0.9 }}
          minZoom={0.1}
          maxZoom={1.8}
          ariaLabelConfig={{
            "node.a11yDescription.default": ui(
              "Press Enter to select a menu. Arrow keys move the preview node.",
            ),
            "node.a11yDescription.keyboardDisabled": ui(
              "Press Enter to select a menu.",
            ),
            "node.a11yDescription.ariaLiveMessage": ({ direction, x, y }) =>
              ui("Moved {0}. Position: {1}, {2}.", {
                0: ui(direction),
                1: uiNumber(x),
                2: uiNumber(y),
              }),
            "edge.a11yDescription.default": ui(
              "Press Enter to select a route.",
            ),
            "controls.ariaLabel": ui("Canvas controls"),
            "controls.zoomIn.ariaLabel": ui("Zoom in"),
            "controls.zoomOut.ariaLabel": ui("Zoom out"),
            "controls.fitView.ariaLabel": ui("Fit view"),
            "controls.interactive.ariaLabel": ui("Toggle canvas interaction"),
            "minimap.ariaLabel": ui("Menu overview"),
            "handle.ariaLabel": ui("Connection point"),
          }}
        >
          <Background color="#d7dcec" gap={22} />
          <Controls
            showZoom={false}
            showFitView={false}
            showInteractive={false}
          >
            <Button
              iconOnly
              type="button"
              icon={<ZoomIn />}
              disabled={zoom >= 1.8}
              onClick={() => void zoomIn()}
            >
              {ui("Zoom in")}
            </Button>
            <Button
              iconOnly
              type="button"
              icon={<ZoomOut />}
              disabled={zoom <= 0.1}
              onClick={() => void zoomOut()}
            >
              {ui("Zoom out")}
            </Button>
            <Button
              iconOnly
              type="button"
              icon={<Scan />}
              onClick={() => setResetCount((count) => count + 1)}
            >
              {ui("Fit view")}
            </Button>
          </Controls>
          <MiniMap
            nodeColor="#5142b9"
            maskColor="rgba(244,246,252,.75)"
            pannable
            zoomable
          />
        </ReactFlow>
      </div>
    </div>
  );
}
