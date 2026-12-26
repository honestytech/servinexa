"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  MiniMap,
  Panel,
  NodeToolbar,
  SelectionMode,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  SmoothStepEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useViewport,
  useStore,
  type NodeProps,
  type Node,
  type NodeChange,
  type Edge,
  type EdgeProps,
  type Connection,
} from "@xyflow/react";
import {
  navigationFor,
  type CanvasMetadata,
  type ExperienceDefinition,
  type ExperienceDocument,
  type ExperienceNode as FlowStep,
} from "@servinexa/contracts";
import { Button, Input, MessageBar, Modal } from "./ui";
import CanvasStepEditor from "./canvas-step-editor";
import {
  addCanvasStep,
  canvasDefinition,
  connectStep,
  deleteCanvasSteps,
  duplicateCanvasSteps,
  stepRoutes,
} from "../lib/canvas-editing";
import { useLocale } from "../lib/i18n";
import {
  orderExperienceNodes,
  separateOverlappingNodes,
} from "../lib/canvas-layout";
import { integrationLabel } from "../lib/menu";
import {
  arrangeExperienceNodes,
  canvasReturnLanes,
  canvasReturnPath,
  type CanvasObstacle,
} from "../lib/canvas-auto-arrange";
import {
  absoluteCanvasNodes,
  apiFlowConnections,
  apiCallPosition,
  canvasApiConnectors,
  realApiLayoutPositions,
  type ApiLinkVisibility,
} from "../lib/canvas-api-connectors";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  Focus,
  Cable,
  EyeOff,
  RotateCcw,
  WandSparkles,
  Plus,
  Pencil,
  TriangleAlert,
  Copy,
  Trash2,
  MousePointer2,
  Hand,
  Search,
  Map as MapIcon,
  Grid3X3,
  Maximize,
  Minimize,
  ListTree,
  TextCursorInput,
  GitBranch,
  Webhook,
  CircleStop,
  X,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignHorizontalDistributeCenter,
  Keyboard,
  SlidersHorizontal,
  Undo2,
  Redo2,
  Minus,
  Scan,
  Route,
  SquareEqual,
} from "lucide-react";

const stepTypes = [
  ["menu", "Menu", ListTree],
  ["collect", "Collect an answer", TextCursorInput],
  ["decision", "Decision", GitBranch],
  ["action", "API action", Webhook],
  ["end", "End session", CircleStop],
] as const;

type ExperienceCard = Node<
  {
    name: string;
    message: string;
    kind: FlowStep["type"];
    entry: boolean;
    choices: Extract<
      ExperienceDefinition["nodes"][string],
      { type: "menu" }
    >["choices"];
    navigation: { id: string; label: string }[];
    routes: ReturnType<typeof stepRoutes>;
    editable: boolean;
    onEdit: () => void;
    onHeaderMeasure?: (height: number) => void;
    operation?: string;
    failure?: { name: string; onInspect: () => void };
  },
  "experience" | "apiConnector"
>;
function ExperienceNode({ data, selected }: NodeProps<ExperienceCard>) {
  const { t } = useLocale();
  const [, kindLabel, KindIcon] = stepTypes.find(
    ([kind]) => kind === data.kind,
  )!;
  const [expanded, setExpanded] = useState(false);
  const choicesId = useId();
  const choices = expanded ? data.choices : data.choices.slice(0, 3);
  const expandLabel = expanded
    ? t("Show fewer choices")
    : t("Show {0} more choices", { 0: data.choices.length - 3 });
  return (
    <div
      className={`flow-card canonical-node${data.operation ? " shared-api-call" : ""}${selected ? " selected" : ""}`}
    >
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        isConnectable={data.editable}
        role="img"
        aria-label={t("Connect to {0}", { 0: data.name })}
      />
      <div className="flow-meta">
        <span
          className="flow-kind"
          role="img"
          aria-label={t(kindLabel)}
          title={t(kindLabel)}
        >
          <KindIcon size={16} aria-hidden="true" />
        </span>
        <strong className="flow-name" title={data.name}>
          {data.name}
        </strong>
      </div>
      {data.entry && <span className="muted small">{t("Entry step")}</span>}
      <p className="flow-title" title={data.operation}>
        {data.operation ?? data.message}
      </p>
      {data.choices.length > 0 && (
        <ul
          id={choicesId}
          className="flow-routes nodrag"
          aria-label={t("Menu choices")}
        >
          {choices.map((choice) => (
            <li
              key={choice.id}
              className={choice.enabled === false ? "unsupported-route" : ""}
            >
              <strong>{choice.id}</strong>
              <span>{choice.label}</span>
              {choice.enabled === false && <small>{t("Unsupported")}</small>}
            </li>
          ))}
        </ul>
      )}
      {data.routes.some((route) => route.key.startsWith("list:")) && (
        <ul className="flow-routes nodrag" aria-label={t("Menu choices")}>
          {data.routes.map((route) => (
            <li key={route.key}>
              <span>{t(route.label)}</span>
            </li>
          ))}
        </ul>
      )}
      {data.navigation.length > 0 && (
        <ul
          className="flow-routes flow-foot nodrag"
          aria-label={t("Navigation for this step")}
        >
          {data.navigation.map((choice) => (
            <li key={choice.id}>
              <strong>{choice.id}</strong>
              <span>{choice.label}</span>
            </li>
          ))}
        </ul>
      )}
      {data.kind === "end" && (
        <div className="flow-foot">{t("Session ends here")}</div>
      )}
      {(data.editable || data.failure || data.choices.length > 3) && (
        <div className="canvas-node-actions nodrag nopan">
          {data.editable && (
            <Button
              type="button"
              iconOnly
              className="secondary canvas-node-edit nodrag nopan"
              icon={<Pencil />}
              onClick={(event) => {
                event.stopPropagation();
                data.onEdit();
              }}
            >
              {t("Edit step")}
            </Button>
          )}
          {data.choices.length > 3 && (
            <Button
              type="button"
              iconOnly
              className="canvas-node-expand nodrag nopan"
              icon={expanded ? <ChevronUp /> : <ChevronDown />}
              aria-controls={choicesId}
              aria-expanded={expanded}
              aria-label={t("{0} for {1}", { 0: expandLabel, 1: data.name })}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                setExpanded((value) => !value);
              }}
            >
              {expandLabel}
            </Button>
          )}
          {data.failure && (
            <Button
              type="button"
              iconOnly
              className="canvas-failure-link nodrag nopan"
              icon={<TriangleAlert />}
              onClick={(event) => {
                event.stopPropagation();
                data.failure!.onInspect();
              }}
            >
              {t("On failure: {0}", { 0: data.failure.name })}
            </Button>
          )}
        </div>
      )}
      {data.routes.map((route, index) => (
        <Handle
          key={route.key}
          id={route.key}
          type="source"
          position={Position.Right}
          style={{ top: `${((index + 1) * 100) / (data.routes.length + 1)}%` }}
          title={t("Connect {0}", {
            0: route.key.startsWith("list:") ? t(route.label) : route.label,
          })}
          aria-label={t("Connect {0}", {
            0: route.key.startsWith("list:") ? t(route.label) : route.label,
          })}
          role="img"
          isConnectable={data.editable}
        />
      ))}
    </div>
  );
}
function ApiConnectorNode({ data }: NodeProps<ExperienceCard>) {
  const { t } = useLocale();
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = header.current;
    if (!element || !data.onHeaderMeasure) return;
    const observer = new ResizeObserver(() =>
      data.onHeaderMeasure?.(element.offsetHeight + 12),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [data.onHeaderMeasure]);
  return (
    <div
      className="shared-api-connector"
      role="group"
      aria-label={t("Shared API connector: {0}", { 0: data.name })}
    >
      {data.entry && (
        <Handle
          id="continuation"
          type="source"
          position={Position.Right}
          isConnectable={false}
        />
      )}
      <header ref={header}>
        <Webhook size={18} aria-hidden="true" />
        <div>
          <strong>{data.name}</strong>
          <small>{data.message}</small>
        </div>
        <Button
          type="button"
          iconOnly
          className="nodrag nopan"
          icon={<Maximize />}
          onClick={(event) => {
            event.stopPropagation();
            data.onEdit();
          }}
        >
          {t("Show individual API steps")}
        </Button>
      </header>
    </div>
  );
}
const nodeTypes = {
  experience: ExperienceNode,
  apiConnector: ApiConnectorNode,
};
function ExperienceConnection(props: EdgeProps) {
  const lane = props.data?.laneY;
  if (typeof lane !== "number")
    return (
      <SmoothStepEdge
        {...props}
        pathOptions={{ borderRadius: 8, offset: 24 }}
      />
    );
  const { id, sourceX, sourceY, targetX, targetY, markerEnd, label, style } =
    props;
  const points = canvasReturnPath(
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
    lane,
    (props.data?.obstacles as CanvasObstacle[] | undefined) ?? [],
  );
  if (!points.length) return null;
  const horizontal = points.filter((point) => point.y === lane);
  return (
    <BaseEdge
      id={id}
      path={points
        .map((point, index) => `${index ? "L" : "M"} ${point.x} ${point.y}`)
        .join(" ")}
      markerEnd={markerEnd}
      label={label}
      labelX={(horizontal[0].x + horizontal[horizontal.length - 1].x) / 2}
      labelY={lane}
      style={style}
    />
  );
}
function ApiHandoffConnection(props: EdgeProps) {
  const [, smoothX, labelY] = getSmoothStepPath({
    ...props,
    borderRadius: 8,
    offset: 24,
  });
  const lane = props.data?.laneY;
  const lanePoints =
    typeof lane === "number"
      ? canvasReturnPath(
          { x: props.sourceX, y: props.sourceY },
          { x: props.targetX, y: props.targetY },
          lane,
          (props.data?.obstacles as CanvasObstacle[] | undefined) ?? [],
        ).filter((point) => point.y === lane)
      : [];
  const labelX = lanePoints.length
    ? (lanePoints[0].x + lanePoints[lanePoints.length - 1].x) / 2
    : smoothX;
  return (
    <>
      <ExperienceConnection {...props} label={undefined} />
      <EdgeLabelRenderer>
        <button
          type="button"
          className="canvas-api-handoff-label nodrag nopan"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${typeof lane === "number" ? lane : labelY}px)`,
          }}
          aria-label={`${String(props.label ?? "")} - ${String(props.data?.inspectLabel ?? "")}`}
          title={props.data?.inspectLabel as string}
          onClick={(event) => {
            event.stopPropagation();
            (props.data?.onInspect as (() => void) | undefined)?.();
          }}
        >
          <Webhook size={12} aria-hidden="true" />
          {props.label}
        </button>
      </EdgeLabelRenderer>
    </>
  );
}
const edgeTypes = {
  experience: ExperienceConnection,
  apiHandoff: ApiHandoffConnection,
};
type CanvasView = "all" | "routes" | "manual";
function CanvasTools({
  revision,
  selected,
  onReset,
  onArrange,
  arranging,
  editable,
  obscured,
  view,
  onViewChange,
  entry,
}: {
  revision: number;
  entry: string;
  selected: string;
  onReset: () => void;
  onArrange: () => void;
  arranging: boolean;
  editable: boolean;
  obscured: boolean;
  view: CanvasView;
  onViewChange: (view: CanvasView) => void;
}) {
  const { t } = useLocale();
  const initialized = useNodesInitialized();
  const {
    fitView,
    fitBounds,
    getNodes,
    getNodesBounds,
    getEdges,
    zoomIn,
    zoomOut,
    zoomTo,
    setViewport,
    getInternalNode,
  } = useReactFlow();
  const { zoom } = useViewport();
  const paneWidth = useStore((state) => state.width);
  const paneHeight = useStore((state) => state.height);
  const fitted = useRef(false);
  // Set once the person zooms or frames the canvas; the readable first view
  // never overrides their choice.
  const framedByUser = useRef(false);
  const previousRevision = useRef(revision);
  const selection = useRef(selected);
  selection.current = selected;
  const show = useCallback(
    (mode: "all" | "routes" | "selection", selection: string) => {
      const ids = new Set([selection]);
      if (mode === "routes")
        getEdges().forEach((edge) => {
          if (
            !edge.hidden &&
            (edge.source === selection || edge.target === selection)
          ) {
            ids.add(edge.source);
            ids.add(edge.target);
          }
        });
      const visible = getNodes().filter(
        (node) => mode === "all" || ids.has(node.id),
      );
      const lanes = getEdges()
        .filter(
          (edge) =>
            !edge.hidden &&
            (mode === "all" || (ids.has(edge.source) && ids.has(edge.target))),
        )
        .flatMap((edge) =>
          typeof edge.data?.laneY === "number" ? [edge.data.laneY] : [],
        );
      if (visible.length && lanes.length) {
        const bounds = getNodesBounds(visible);
        const top = Math.min(bounds.y, ...lanes);
        const bottom = Math.max(bounds.y + bounds.height, ...lanes);
        void fitBounds(
          {
            x: bounds.x - 32,
            y: top,
            width: bounds.width + 64,
            height: bottom - top,
          },
          { padding: 0.2 },
        );
        return;
      }
      void fitView({
        padding: 0.2,
        maxZoom: 1,
        ...(mode !== "all" ? { nodes: [...ids].map((id) => ({ id })) } : {}),
      });
    },
    [fitView, fitBounds, getNodes, getNodesBounds, getEdges],
  );
  useEffect(() => {
    if (!initialized) return;
    if (fitted.current && previousRevision.current === revision) return;
    if (fitted.current && view === "manual") {
      previousRevision.current = revision;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const first = !fitted.current;
      fitted.current = true;
      previousRevision.current = revision;
      // Open readable (approved canvas: cards at 100%). When the whole flow
      // would only fit below 60%, start at 100% with the selected or entry
      // step at the top left instead; Fit view still shows everything.
      // Phones keep the whole-flow overview (decision).
      const focus = selection.current || entry;
      if (
        first &&
        !framedByUser.current &&
        view === "all" &&
        focus &&
        paneWidth >= 600 &&
        paneHeight
      ) {
        const bounds = getNodesBounds(
          getNodes().filter((node) => !node.hidden && !node.parentId),
        );
        const fit = Math.min(
          paneWidth / (bounds.width * 1.4 || 1),
          paneHeight / (bounds.height * 1.4 || 1),
        );
        if (fit < 0.6) {
          // Absolute position: API steps inside a shared connector store a
          // position relative to it.
          const point = getInternalNode(focus)?.internals.positionAbsolute;
          if (point) {
            onViewChange("manual");
            // Top-left, leaving room for the selection toolbar above it.
            void setViewport({
              x: 48 - point.x,
              y: 72 - point.y,
              zoom: 1,
            });
            return;
          }
        }
      }
      show(view === "manual" ? "selection" : view, selection.current);
    });
    return () => cancelAnimationFrame(frame);
    // Only layout changes refit; pane size and entry are read when they do.
  }, [initialized, revision, show, view]);
  useEffect(() => {
    if (!initialized || view !== "routes") return;
    const frame = requestAnimationFrame(() => show("routes", selected));
    return () => cancelAnimationFrame(frame);
  }, [initialized, selected, show, view]);
  return (
    <Panel
      position="bottom-center"
      className="canvas-view-tools"
      hidden={obscured}
    >
      <div role="group" aria-label={t("Canvas navigation views")}>
        <Button
          type="button"
          iconOnly
          icon={<Minus />}
          disabled={zoom <= 0.1}
          onClick={() => {
            framedByUser.current = true;
            onViewChange("manual");
            void zoomOut();
          }}
        >
          {t("Zoom out")}
        </Button>
        <Button
          type="button"
          iconOnly
          icon={<Plus />}
          disabled={zoom >= 2}
          onClick={() => {
            framedByUser.current = true;
            onViewChange("manual");
            void zoomIn();
          }}
        >
          {t("Zoom in")}
        </Button>
        <Button
          iconOnly
          type="button"
          icon={<Scan />}
          aria-pressed={view === "all"}
          onClick={() => {
            framedByUser.current = true;
            onViewChange("all");
            show("all", "");
          }}
        >
          {t("Fit view")}
        </Button>
        <Button
          iconOnly
          type="button"
          icon={<Route />}
          disabled={!selected}
          aria-pressed={!!selected && view === "routes"}
          onClick={() => {
            framedByUser.current = true;
            onViewChange("routes");
            show("routes", selected);
          }}
        >
          {t("Focus selected routes")}
        </Button>
        <Button
          type="button"
          iconOnly
          icon={<SquareEqual />}
          onClick={() => {
            framedByUser.current = true;
            onViewChange("manual");
            void zoomTo(1);
          }}
        >
          {t("Zoom to 100 percent")}
        </Button>
        <Button
          iconOnly
          type="button"
          icon={<WandSparkles />}
          disabled={!editable || !initialized || arranging}
          aria-busy={arranging}
          onClick={onArrange}
        >
          {t(arranging ? "Arranging canvas..." : "Auto-arrange")}
        </Button>
        <Button
          iconOnly
          type="button"
          icon={<RotateCcw />}
          onClick={() => {
            onViewChange("all");
            onReset();
          }}
        >
          {t("Reset layout")}
        </Button>
        <output aria-label={t("Zoom level")} aria-live="off">
          {Math.round(zoom * 100)}%
        </output>
      </div>
    </Panel>
  );
}
type CanvasProps = {
  document: ExperienceDocument;
  selected: string;
  editable: boolean;
  onSelect: (id: string) => void;
  onChange: (document: ExperienceDocument) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  overlayOpen?: boolean;
  onEditingChange: (editing: boolean) => void;
  startEditing?: string;
  /** Validation issues in the working copy, for the status pill. */
  issueCount?: number;
  /** Workspace panel buttons (Flow settings, Simulator) shown in the
   * toolbar's Panels group, before Add step. */
  panelActions?: ReactNode;
};

export default function ExperienceCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasDesigner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasDesigner({
  document: documentValue,
  selected,
  editable,
  onSelect,
  onChange,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  overlayOpen = false,
  onEditingChange,
  startEditing,
  issueCount = 0,
  panelActions,
}: CanvasProps) {
  const { t } = useLocale();
  const definition = canvasDefinition(documentValue);
  const canvas = documentValue.canvas;
  const {
    fitView,
    fitBounds,
    getNodesBounds,
    getNodes,
    screenToFlowPosition,
    zoomTo,
  } = useReactFlow<ExperienceCard>();
  const wideToolbar = useStore((state) => state.width >= 1024);
  const root = useRef<HTMLDivElement>(null);
  const editorClose = useRef<(() => void) | null>(null);
  const [editing, setEditing] = useState<string | null>(startEditing ?? null);
  useEffect(() => {
    onEditingChange(editing !== null);
    return () => onEditingChange(false);
  }, [editing, onEditingChange]);
  const [selection, setSelection] = useState<string[]>([selected]);
  const [view, setView] = useState<CanvasView>("all");
  const pendingSelection = useRef<string[] | null>(null);
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const [includeFailureRoutes, setIncludeFailureRoutes] = useState(false);
  const [apiLinkVisibility, setApiLinkVisibility] =
    useState<ApiLinkVisibility>("selected");
  const [inspectedConnection, setInspectedConnection] = useState<{
    id: string;
    selection: string;
  } | null>(null);
  const [stepLinksOpen, setStepLinksOpen] = useState({
    incoming: false,
    outgoing: false,
  });
  const stepLinksId = useId();
  const [arranging, setArranging] = useState(false);
  const [sharedApis, setSharedApis] = useState(true);
  const [connectorPositions, setConnectorPositions] = useState<
    CanvasMetadata["positions"]
  >({});
  const [connectorHeights, setConnectorHeights] = useState<
    Record<string, number>
  >({});
  const previousConnectors = useRef<{
    connectors: ReturnType<typeof canvasApiConnectors>;
    positions: CanvasMetadata["positions"];
  } | null>(null);
  const pendingConnectionFocus = useRef<{
    id: string;
    source: string;
    target: string;
    selection: string;
  } | null>(null);
  const arrangeRequest = useRef(0);
  const currentDocument = useRef(documentValue);
  currentDocument.current = documentValue;
  const currentEditable = useRef(editable);
  currentEditable.current = editable;
  useEffect(
    () => () => {
      arrangeRequest.current++;
    },
    [],
  );
  const [shortcuts, setShortcuts] = useState(false);
  const [tools, setTools] = useState(false);
  useEffect(() => {
    if (overlayOpen) {
      setTools(false);
      setPalette(false);
      setSearch(false);
    }
  }, [overlayOpen]);
  const [context, setContext] = useState<{
    x: number;
    y: number;
    node?: string;
  } | null>(null);
  const selectionChanged = useCallback(
    ({ nodes }: { nodes: ExperienceCard[] }) => {
      const ids = nodes.map((node) => node.id);
      if (!ids.length) setView((view) => (view === "routes" ? "manual" : view));
      setSelection((previous) =>
        previous.length === ids.length &&
        previous.every((id, index) => id === ids[index])
          ? previous
          : ids,
      );
    },
    [],
  );
  const [palette, setPalette] = useState(false);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [hand, setHand] = useState(false);
  const [snap, setSnap] = useState(false);
  // Shown by default on wide canvases (approved canvas) until toggled.
  const [minimapChoice, setMinimap] = useState<boolean | null>(null);
  const minimap = minimapChoice ?? wideToolbar;
  const [fullscreen, setFullscreen] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<string[] | null>(null);
  const clipboard = useRef<{
    document: ExperienceDocument;
    ids: string[];
    positions: CanvasMetadata["positions"];
    pastes: number;
  } | null>(null);
  const run = (work: () => void) => {
    try {
      work();
      setError("");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "The canvas change could not be applied.",
      );
    }
  };
  const positions = () => ({
    ...canvas.positions,
    ...Object.fromEntries(
      absoluteCanvasNodes(getNodes())
        .filter((node) => definition.nodes[node.id] && !node.parentId)
        .map((node) => [node.id, node.position]),
    ),
  });
  const addStep = (kind: FlowStep["type"], point?: { x: number; y: number }) =>
    run(() => {
      if (!editable) return;
      const labels = {
        menu: "Menu",
        collect: "Collect an answer",
        decision: "Decision",
        action: "API action",
        end: "End session",
      };
      const bounds = root.current!.getBoundingClientRect();
      const position =
        point ??
        screenToFlowPosition({
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
        });
      const added = addCanvasStep(
        documentValue,
        kind,
        position,
        t(labels[kind]),
        t("Continue"),
      );
      pendingSelection.current = [added.id];
      onChange(added.document);
      onSelect(added.id);
      setSelection([added.id]);
      setEditing(added.id);
      setPalette(false);
      setContext(null);
    });
  const focus = (ids: string[], laneY?: number) => {
    setView("manual");
    if (laneY !== undefined) {
      const bounds = getNodesBounds(
        getNodes().filter((node) => ids.includes(node.id)),
      );
      const all = getNodesBounds(getNodes());
      const top = Math.min(bounds.y, laneY);
      const bottom = Math.max(bounds.y + bounds.height, laneY);
      void fitBounds(
        {
          x: Math.min(bounds.x, all.x) - 48,
          y: top,
          width:
            Math.max(bounds.x + bounds.width, all.x + all.width) -
            Math.min(bounds.x, all.x) +
            96,
          height: bottom - top,
        },
        { padding: 0.3 },
      );
      return;
    }
    void fitView({
      nodes: ids.map((id) => ({ id })),
      padding: 0.3,
      maxZoom: 1,
    });
  };
  const edit = (id: string) => {
    if (!editable) return;
    setInspectedConnection(null);
    setSelectedEdges([]);
    onSelect(id);
    setEditing(id);
    setPalette(false);
    setSearch(false);
    setTools(false);
  };
  const duplicate = () =>
    run(() => {
      if (!editable || !selection.length) return;
      const result = duplicateCanvasSteps(
        documentValue,
        selection,
        positions(),
        t("copy"),
      );
      onChange(result.document);
      pendingSelection.current = result.ids;
      onSelect(result.ids[0]!);
      setSelection(result.ids);
    });
  const copy = () => {
    if (selection.length)
      clipboard.current = {
        document: documentValue,
        ids: selection,
        positions: positions(),
        pastes: 0,
      };
  };
  const paste = () =>
    run(() => {
      const source = clipboard.current;
      if (!editable || !source) return;
      const offset = source.pastes * 48;
      const result = duplicateCanvasSteps(
        documentValue,
        source.ids,
        Object.fromEntries(
          Object.entries(source.positions).map(([id, point]) => [
            id,
            { x: point.x + offset, y: point.y + offset },
          ]),
        ),
        t("copy"),
        source.document,
      );
      source.pastes++;
      onChange(result.document);
      pendingSelection.current = result.ids;
      onSelect(result.ids[0]!);
      setSelection(result.ids);
    });
  useEffect(() => {
    const changed = () =>
      setFullscreen(
        !!root.current && !!document.fullscreenElement?.contains(root.current),
      );
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const align = (mode: "left" | "top" | "horizontal") => {
    if (!editable || selection.length < 2) return;
    const selected = getNodes()
      .filter((node) => layoutSelection.has(node.id))
      .sort((a, b) => a.position.x - b.position.x);
    if (selected.length < 2) return;
    const left = Math.min(...selected.map((node) => node.position.x));
    const top = Math.min(...selected.map((node) => node.position.y));
    const right = Math.max(...selected.map((node) => node.position.x));
    const next = positions();
    selected.forEach((node, index) => {
      next[node.id] = {
        x:
          mode === "left"
            ? left
            : mode === "horizontal"
              ? left + (index * (right - left)) / (selected.length - 1)
              : node.position.x,
        y: mode === "top" ? top : node.position.y,
      };
    });
    const arranged = realApiLayoutPositions(next, connectors);
    emittedPositions.current = arranged;
    onChange({ ...documentValue, canvas: { ...canvas, positions: arranged } });
  };
  const removeSelection = () => {
    if (!editable) return;
    if (selection.length) setDeleting(selection);
    else
      run(() => {
        let next = documentValue;
        for (const edge of edges.filter((edge) =>
          selectedEdges.includes(edge.id),
        ))
          for (const route of (edge.data?.routes as string[]) ?? [])
            next = connectStep(next, edge.source, route, null);
        onChange(next);
        setSelectedEdges([]);
      });
  };
  const orderedNodes = orderExperienceNodes(definition);
  const forwardTargets = new Set(
    Object.values(definition.nodes).flatMap((node) =>
      stepRoutes(node).flatMap((route) => (route.target ? [route.target] : [])),
    ),
  );
  const cardNodes = orderedNodes.filter(
    ({ id }) =>
      id !== definition.navigation.goodbye_target ||
      id === definition.entry ||
      forwardTargets.has(id),
  );
  const stepNames = new Map(
    cardNodes.map(({ id }, index) => [
      id,
      integrationLabel(id, canvas.names[id], t("Step {0}", { 0: index + 1 })),
    ]),
  );
  const showStepLinks = (direction?: "incoming" | "outgoing") => {
    setStepLinksOpen((open) =>
      direction
        ? { ...open, [direction]: true }
        : open.incoming || open.outgoing
          ? open
          : { ...open, incoming: true },
    );
  };
  const selectStep = (id: string) => {
    onSelect(id);
    setNodes((items) =>
      items.map((item) => ({ ...item, selected: item.id === id })),
    );
    setSelection([id]);
    setSelectedEdges([]);
    setInspectedConnection(null);
    showStepLinks();
  };
  const inspectConnection = (
    source: string,
    target: string,
    id: string,
    next: string,
    direction: "incoming" | "outgoing" = "incoming",
  ) => {
    selectStep(next);
    showStepLinks(direction);
    pendingConnectionFocus.current = { id, source, target, selection: next };
    setInspectedConnection({ id, selection: next });
  };
  const cards: ExperienceCard[] = cardNodes.map(({ id, depth }) => {
    const node = definition.nodes[id]!;
    const navigation = navigationFor(definition, id);
    return {
      id,
      type: "experience",
      position: canvas.positions[id] ?? { x: depth * 290, y: 50 },
      selected: id === selected,
      data: {
        name: stepNames.get(id)!,
        kind: node.type,
        routes: stepRoutes(node),
        editable,
        onEdit: () => edit(id),
        ...(node.type === "action" && definition.nodes[node.failure]
          ? {
              failure: {
                name: stepNames.get(node.failure)!,
                onInspect: () =>
                  inspectConnection(
                    id,
                    node.failure,
                    `${id}:failure:${node.failure}`,
                    node.failure,
                  ),
              },
            }
          : {}),
        entry: id === definition.entry,
        choices: node.type === "menu" ? node.choices : [],
        navigation: [
          ...(navigation.history_return
            ? [{ id: "0", label: t("Previous screen") }]
            : []),
          ...(navigation.main_menu_return
            ? [{ id: "00", label: t("Main menu") }]
            : []),
          ...(navigation.goodbye_target
            ? [{ id: "99", label: t("Goodbye") }]
            : []),
        ],
        message:
          "message" in node
            ? (definition.messages[node.message] ?? "")
            : t("Decision"),
      },
    };
  });
  const groupedCalls = new Set(
    (sharedApis ? canvasApiConnectors(documentValue, cards) : []).flatMap(
      (connector) => connector.calls.map((call) => call.id),
    ),
  );
  const repairNodes = (items: ExperienceCard[]) => {
    const ordinary = items.filter((node) => !groupedCalls.has(node.id));
    if (
      ordinary.some((node) => !node.measured?.width || !node.measured?.height)
    )
      return items;
    const repaired = new Map(
      separateOverlappingNodes(ordinary).map((node) => [node.id, node]),
    );
    return items.map((node) => repaired.get(node.id) ?? node);
  };
  const [nodes, setNodes, onNodesChange] = useNodesState<ExperienceCard>(
    repairNodes(cards),
  );
  const connectorNodes =
    previousConnectors.current?.positions !== canvas.positions
      ? nodes.map((node) => ({
          ...node,
          position: canvas.positions[node.id] ?? node.position,
        }))
      : nodes;
  const availableConnectors = canvasApiConnectors(
    documentValue,
    connectorNodes,
    {
      heights: connectorHeights,
      previous: previousConnectors.current ?? undefined,
    },
  );
  previousConnectors.current = {
    connectors: availableConnectors,
    positions: canvas.positions,
  };
  const connectors = sharedApis ? availableConnectors : [];
  const connectorByCall = new Map(
    connectors.flatMap((connector) =>
      connector.calls.map((call) => [call.id, connector.id] as const),
    ),
  );
  const layoutSelection = new Set(
    selection.map((id) => connectorByCall.get(id) ?? id),
  );
  const toggleSharedApis = (value: boolean) => {
    arrangeRequest.current++;
    setArranging(false);
    setSharedApis(value);
    setConnectorPositions({});
    setLayoutRevision((value) => value + 1);
    setView("all");
  };
  const displayedNodes: ExperienceCard[] = connectors.map((connector) => ({
    id: connector.id,
    type: "apiConnector",
    position: connectorPositions[connector.id] ?? connector.position,
    width: connector.width,
    height: connector.height,
    measured: { width: connector.width, height: connector.height },
    selectable: false,
    connectable: false,
    focusable: false,
    deletable: false,
    data: {
      name: integrationLabel(connector.name),
      message: t("{0} actions · {1} calls", {
        0: new Set(connector.calls.map((call) => call.operation)).size,
        1: connector.calls.length,
      }),
      kind: "action",
      entry: connector.calls.some((call) => call.id === definition.entry),
      choices: [],
      navigation: [],
      routes: [],
      editable,
      onEdit: () => toggleSharedApis(false),
      onHeaderMeasure: (height) =>
        setConnectorHeights((previous) =>
          previous[connector.id] === height
            ? previous
            : { ...previous, [connector.id]: height },
        ),
    },
  }));
  for (const node of nodes) {
    const connector = connectors.find(
      (connector) => connectorByCall.get(node.id) === connector.id,
    );
    if (!connector) displayedNodes.push(node);
    else {
      const index = connector.calls.findIndex((call) => call.id === node.id);
      displayedNodes.push({
        ...node,
        parentId: connector.id,
        extent: "parent",
        draggable: false,
        position: apiCallPosition(index, connector),
        height: undefined,
        measured: { width: 304, height: connector.calls[index].height },
        style: { width: 304 },
        data: {
          ...node.data,
          operation: connector.calls[index]!.operation,
          navigation: [],
        },
      });
    }
  }
  const previousPositions = useRef(canvas.positions);
  const previousSelection = useRef(selected);
  const emittedPositions = useRef<CanvasMetadata["positions"] | null>(null);
  const [layoutRevision, setLayoutRevision] = useState(0);
  useEffect(() => {
    const reload = previousPositions.current !== canvas.positions;
    if (reload) setConnectorPositions({});
    previousPositions.current = canvas.positions;
    const repair = reload && canvas.positions !== emittedPositions.current;
    const selectionChanged = previousSelection.current !== selected;
    previousSelection.current = selected;
    const preferred = pendingSelection.current;
    pendingSelection.current = null;
    setNodes((items) => {
      const previous = new Map(items.map((item) => [item.id, item]));
      const updated = cards.map((item) => ({
        ...previous.get(item.id),
        ...item,
        selected: preferred
          ? preferred.includes(item.id)
          : selectionChanged
            ? item.id === selected
            : (previous.get(item.id)?.selected ?? item.selected),
        position: reload
          ? item.position
          : (previous.get(item.id)?.position ?? item.position),
      }));
      return repair ? repairNodes(updated) : updated;
    });
  }, [documentValue, selected, editable, t, setNodes]);
  const edges: Edge[] = [];
  for (const { id } of orderedNodes) {
    const node = definition.nodes[id]!;
    const link = (
      target: string,
      label = "",
      failure = false,
      routes: string[] = [],
    ) =>
      edges.push({
        id: `${id}:${routes.join(",")}:${target}`,
        source: id,
        target,
        sourceHandle: routes[0],
        targetHandle: "in",
        data: { routes, failure },
        selected: selectedEdges.includes(`${id}:${routes.join(",")}:${target}`),
        label,
        type: "experience",
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: failure ? "#945000" : "#5142b9",
        },
        className: failure
          ? "canonical-failure-edge"
          : "canonical-forward-edge",
      });
    if (node.type === "collect")
      link(node.next, t("Collected"), false, ["next"]);
    if (node.type === "menu") {
      if (node.list)
        stepRoutes(node).forEach((route) =>
          link(route.target!, t(route.label), false, [route.key]),
        );
      const routes = new Map<string, typeof node.choices>();
      node.choices
        .filter((choice) => choice.enabled !== false && choice.target)
        .forEach((choice) =>
          routes.set(choice.target!, [
            ...(routes.get(choice.target!) ?? []),
            choice,
          ]),
        );
      routes.forEach((choices, target) =>
        link(
          target,
          choices.length === 1
            ? choices[0]!.label
            : choices.map((choice) => choice.id).join(", "),
          false,
          choices.map((choice) => `choice:${node.choices.indexOf(choice)}`),
        ),
      );
    }
    if (node.type === "decision") {
      node.cases.forEach((item, index) =>
        link(item.target, t("Condition {0}", { 0: index + 1 }), false, [
          `case:${index}`,
        ]),
      );
      link(node.default, t("Otherwise"), false, ["default"]);
    }
    if (node.type === "action") {
      if (node.routing)
        Object.entries(node.routing.targets).forEach(([value, target]) =>
          link(target, t("API response: {0}", { 0: value }), false, [
            `route:${value}`,
          ]),
        );
      else link(node.success, t("Success"), false, ["success"]);
      link(node.failure, t("Failure"), true, ["failure"]);
    }
  }
  const inspected =
    inspectedConnection?.selection === selected &&
    edges.some((edge) => edge.id === inspectedConnection.id)
      ? inspectedConnection.id
      : null;
  for (const edge of edges) {
    edge.hidden =
      !includeFailureRoutes &&
      edge.data?.failure === true &&
      edge.id !== inspected &&
      !edge.selected;
    if (edge.id === inspected) edge.className += " canonical-inspected-edge";
  }
  const renderedEdges = apiFlowConnections(
    definition,
    edges,
    connectorByCall,
    selection,
    inspected,
    apiLinkVisibility,
  );
  const absoluteNodes = absoluteCanvasNodes(displayedNodes);
  const returnLanes = canvasReturnLanes(
    absoluteNodes,
    renderedEdges.filter((edge) => !edge.hidden),
  );
  for (const edge of renderedEdges) {
    const incoming = selection.includes(edge.target);
    const outgoing = selection.includes(edge.source);
    if (incoming || outgoing) {
      edge.className += ` canonical-connected-edge${incoming ? " canonical-incoming-highlight" : ""}${outgoing ? " canonical-outgoing-highlight" : ""}`;
      if (edge.markerEnd && typeof edge.markerEnd !== "string")
        edge.markerEnd = {
          ...edge.markerEnd,
          color: edge.data?.failure ? "#b42318" : "#6554d9",
        };
    }
    const laneY = returnLanes.get(edge.id);
    if (laneY !== undefined) {
      edge.data = {
        ...edge.data,
        laneY,
        obstacles: absoluteNodes.map((node) => ({
          x: node.position.x,
          y: node.position.y,
          width: node.measured?.width || node.width || 256,
          height:
            node.type === "apiConnector"
              ? (connectors.find((connector) => connector.id === node.id)
                  ?.headerHeight ?? 88) - 12
              : node.measured?.height || node.height || 192,
        })),
      };
      edge.className += " canonical-return-edge";
    }
    const calls = edge.data?.apiCalls as string[] | undefined;
    if (calls?.length) {
      const call = calls[0]!;
      const step = definition.nodes[call]!;
      const action =
        step.type === "action"
          ? integrationLabel(step.capability.split(".").at(-1)!)
          : stepNames.get(call)!;
      if (edge.data?.showApiLabel)
        edge.label = t("{0} · API: {1}", {
          0: String(edge.label ?? ""),
          1: action,
        });
      edge.data = {
        ...edge.data,
        inspectLabel: t("Inspect API call: {0}", {
          0: calls.map((id) => stepNames.get(id)).join(", "),
        }),
        onInspect: () => {
          selectStep(call);
          focus([call]);
        },
      };
    }
  }
  useEffect(() => {
    const pending = pendingConnectionFocus.current;
    if (!pending) return;
    const edge = renderedEdges.find((edge) => edge.id === pending.id);
    if (!edge) {
      pendingConnectionFocus.current = null;
      return;
    }
    const frame = requestAnimationFrame(() => {
      pendingConnectionFocus.current = null;
      const laneY = edge.hidden ? undefined : edge.data?.laneY;
      focus(
        [pending.source, pending.target],
        typeof laneY === "number" ? laneY : undefined,
      );
      const selectedNode = [
        ...(root.current?.querySelectorAll<HTMLElement>(
          ".react-flow__node[data-id]",
        ) ?? []),
      ].find((node) => node.getAttribute("data-id") === pending.selection);
      (selectedNode ?? root.current)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [renderedEdges]);
  const focusedStep = selection.includes(selected)
    ? selected
    : (selection[0] ?? "");
  const incoming = edges.filter((edge) => edge.target === focusedStep);
  const outgoing = edges.filter((edge) => edge.source === focusedStep);
  const stepLinksVisible = !editing && !overlayOpen && !search && !palette;
  const incomingVisible =
    stepLinksOpen.incoming && incoming.length > 0 && stepLinksVisible;
  const outgoingVisible =
    stepLinksOpen.outgoing && outgoing.length > 0 && stepLinksVisible;
  const move = (changes: NodeChange<ExperienceCard>[]) => {
    for (const change of changes)
      if (
        change.type === "dimensions" &&
        change.dimensions &&
        connectorByCall.has(change.id)
      ) {
        const height = change.dimensions.height;
        if (connectorHeights[change.id] !== height) {
          setConnectorHeights((previous) =>
            previous[change.id] === height
              ? previous
              : { ...previous, [change.id]: height },
          );
          setLayoutRevision((value) => value + 1);
        }
      }
    const groupMoves = changes.filter(
      (change) =>
        change.type === "position" &&
        connectors.some((connector) => connector.id === change.id),
    );
    for (const change of groupMoves)
      if (change.type === "position" && change.position)
        setConnectorPositions((previous) => ({
          ...previous,
          [change.id]: change.position!,
        }));
    changes = changes
      .filter((change) => !("id" in change) || definition.nodes[change.id])
      .filter(
        (change) =>
          !(
            (change.type === "position" || change.type === "dimensions") &&
            connectorByCall.has(change.id)
          ),
      );
    onNodesChange(changes);
    if (changes.some((change) => change.type === "dimensions")) {
      setNodes(repairNodes);
      setLayoutRevision((value) => value + 1);
    }
    const nextPositions = positions();
    for (const change of changes)
      if (
        change.type === "position" &&
        change.position &&
        change.dragging === undefined
      )
        nextPositions[change.id] = change.position;
    if (
      editable &&
      changes.some(
        (change) =>
          change.type === "position" &&
          change.position &&
          change.dragging === undefined,
      )
    ) {
      emittedPositions.current = nextPositions;
      onChange({
        ...documentValue,
        canvas: { ...canvas, positions: nextPositions },
      });
    }
  };
  return (
    <div
      ref={root}
      tabIndex={0}
      className="canonical-canvas"
      role="region"
      aria-label={t("Experience canvas")}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setTools(false);
          setPalette(false);
          setSearch(false);
          // The step editor asks before discarding unapplied edits.
          if (editing && editorClose.current) editorClose.current();
          else setEditing(null);
          setContext(null);
          return;
        }
        if (
          (event.target as HTMLElement).closest(
            "input,textarea,select,[contenteditable=true]",
          )
        )
          return;
        const command = event.metaKey || event.ctrlKey;
        const key = event.key.toLowerCase();
        if (command && ["z", "y", "d", "c", "v", "a", "f"].includes(key)) {
          event.preventDefault();
          event.stopPropagation();
          if (key === "z") event.shiftKey ? onRedo() : onUndo();
          if (key === "y") onRedo();
          if (key === "d") duplicate();
          if (key === "c") copy();
          if (key === "v") paste();
          if (key === "a") {
            setNodes((items) =>
              items.map((node) => ({ ...node, selected: true })),
            );
            setSelection(nodes.map((node) => node.id));
          }
          if (key === "f") setSearch((value) => !value);
        } else if (event.key === "Delete" || event.key === "Backspace") {
          if (editable && (selection.length || selectedEdges.length)) {
            event.preventDefault();
            event.stopPropagation();
            removeSelection();
          }
        } else if (key === "h") setHand(true);
        else if (key === "v") setHand(false);
        else if (key === "0") {
          event.preventDefault();
          setView("all");
          void fitView({ padding: 0.2 });
        } else if (key === "1") {
          event.preventDefault();
          setView("manual");
          void zoomTo(1);
        } else if (event.key === "Escape") {
          setPalette(false);
          setSearch(false);
          setEditing(null);
          setContext(null);
        }
      }}
    >
      <div
        className={`canvas-command-bar${wideToolbar ? " canvas-command-bar-wide" : ""}`}
        role="toolbar"
        aria-label={t("Canvas editing tools")}
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
            return;
          const buttons = [
            ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            ),
          ].filter((button) => button.getClientRects().length > 0);
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          event.stopPropagation();
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (index +
                    (event.key === "ArrowRight" ? 1 : -1) +
                    buttons.length) %
                  buttons.length;
          buttons[next]?.focus();
        }}
      >
        <div
          className="canvas-tool-group canvas-history-group"
          role="group"
          aria-label={t("Canvas history")}
        >
          <Button
            type="button"
            iconOnly
            icon={<Undo2 />}
            disabled={!canUndo}
            onClick={onUndo}
          >
            {t("Undo canvas change")}
          </Button>
          <Button
            type="button"
            iconOnly
            icon={<Redo2 />}
            disabled={!canRedo}
            onClick={onRedo}
          >
            {t("Redo canvas change")}
          </Button>
        </div>
        {wideToolbar && (
          <div
            className="canvas-tool-group"
            role="group"
            aria-label={t("Canvas tools")}
          >
            <Button
              type="button"
              iconOnly
              icon={<MousePointer2 />}
              aria-pressed={!hand}
              onClick={() => setHand(false)}
              title={t("Drag to select. Hold Shift for multiple steps.")}
            >
              {t("Select tool")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<Hand />}
              aria-pressed={hand}
              onClick={() => setHand(true)}
              title={t("Drag to pan. Hold Space to pan temporarily.")}
            >
              {t("Hand tool")}
            </Button>
          </div>
        )}
        <Button
          type="button"
          iconOnly
          icon={<Search />}
          aria-expanded={search}
          onClick={() => {
            setSearch(!search);
            setPalette(false);
            setTools(false);
          }}
        >
          {t("Search steps")}
        </Button>
        {!wideToolbar && (
          <Button
            type="button"
            iconOnly
            icon={<SlidersHorizontal />}
            aria-expanded={tools}
            aria-controls="canvas-secondary-tools"
            onClick={() => setTools(!tools)}
          >
            {t("More canvas tools")}
          </Button>
        )}
        <div
          id="canvas-secondary-tools"
          className="canvas-secondary-tools"
          hidden={!tools && !wideToolbar}
        >
          {!wideToolbar && (
            <>
              <div
                className="canvas-tool-group"
                role="group"
                aria-label={t("Canvas tools")}
              >
                <Button
                  type="button"
                  iconOnly
                  icon={<MousePointer2 />}
                  aria-pressed={!hand}
                  onClick={() => setHand(false)}
                  title={t("Drag to select. Hold Shift for multiple steps.")}
                >
                  {t("Select tool")}
                </Button>
                <Button
                  type="button"
                  iconOnly
                  icon={<Hand />}
                  aria-pressed={hand}
                  onClick={() => setHand(true)}
                  title={t("Drag to pan. Hold Space to pan temporarily.")}
                >
                  {t("Hand tool")}
                </Button>
              </div>
              <div
                className="canvas-tool-group"
                role="group"
                aria-label={t("Selection actions")}
              >
                <Button
                  type="button"
                  iconOnly
                  icon={<Pencil />}
                  disabled={!editable || selection.length !== 1}
                  onClick={() => edit(selection[0]!)}
                >
                  {t("Edit selected step")}
                </Button>
                <Button
                  type="button"
                  iconOnly
                  icon={<Copy />}
                  disabled={!editable || !selection.length}
                  onClick={duplicate}
                  title={t("Duplicate · Ctrl/Cmd+D")}
                >
                  {t("Duplicate selection")}
                </Button>
                <Button
                  type="button"
                  iconOnly
                  className="secondary danger"
                  icon={<Trash2 />}
                  disabled={
                    !editable || (!selection.length && !selectedEdges.length)
                  }
                  onClick={removeSelection}
                >
                  {t("Delete selection")}
                </Button>
              </div>
            </>
          )}
          <div
            className="canvas-tool-group"
            role="group"
            aria-label={t("Arrange steps")}
          >
            <Button
              type="button"
              iconOnly
              icon={<AlignStartVertical />}
              disabled={!editable || layoutSelection.size < 2}
              onClick={() => align("left")}
            >
              {t("Align left")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<AlignStartHorizontal />}
              disabled={!editable || layoutSelection.size < 2}
              onClick={() => align("top")}
            >
              {t("Align top")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<AlignHorizontalDistributeCenter />}
              disabled={!editable || layoutSelection.size < 3}
              onClick={() => align("horizontal")}
            >
              {t("Distribute horizontally")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<Grid3X3 />}
              aria-pressed={snap}
              onClick={() => setSnap(!snap)}
            >
              {t("Snap to grid")}
            </Button>
          </div>
          <div
            className="canvas-tool-group"
            role="group"
            aria-label={t("Canvas routes")}
          >
            {availableConnectors.length > 0 && (
              <Button
                type="button"
                iconOnly
                icon={<Webhook />}
                aria-pressed={sharedApis}
                onClick={() => toggleSharedApis(!sharedApis)}
              >
                {t("Group API calls")}
              </Button>
            )}
            {connectors.length > 0 && (
              <div
                className="canvas-api-link-modes"
                role="group"
                aria-label={t("API links")}
              >
                {(
                  [
                    ["selected", "API links: Selected", Focus],
                    ["all", "API links: All", Cable],
                    ["hidden", "API links: Hidden", EyeOff],
                  ] as const
                ).map(([mode, label, Icon]) => (
                  <Button
                    key={mode}
                    type="button"
                    iconOnly
                    icon={<Icon />}
                    aria-pressed={apiLinkVisibility === mode}
                    onClick={() => {
                      if (apiLinkVisibility === mode) return;
                      setApiLinkVisibility(mode);
                      setInspectedConnection(null);
                      setSelectedEdges([]);
                    }}
                  >
                    {t(label)}
                  </Button>
                ))}
              </div>
            )}
            <Button
              type="button"
              iconOnly
              icon={<Route />}
              aria-pressed={includeFailureRoutes}
              onClick={() => {
                setIncludeFailureRoutes((value) => !value);
                setInspectedConnection(null);
                setSelectedEdges([]);
              }}
            >
              {t("Include failure routes")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<ListTree />}
              disabled={!incoming.length || !!editing || overlayOpen}
              aria-expanded={incomingVisible}
              aria-pressed={incomingVisible}
              aria-controls={
                incomingVisible ? `${stepLinksId}-incoming` : undefined
              }
              onClick={() => {
                setStepLinksOpen((open) => ({
                  ...open,
                  incoming: !incomingVisible,
                }));
                setSearch(false);
                setPalette(false);
              }}
            >
              {t("Incoming steps")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<GitBranch />}
              disabled={!outgoing.length || !!editing || overlayOpen}
              aria-expanded={outgoingVisible}
              aria-pressed={outgoingVisible}
              aria-controls={
                outgoingVisible ? `${stepLinksId}-outgoing` : undefined
              }
              onClick={() => {
                setStepLinksOpen((open) => ({
                  ...open,
                  outgoing: !outgoingVisible,
                }));
                setSearch(false);
                setPalette(false);
              }}
            >
              {t("Outgoing steps")}
            </Button>
          </div>
          <span className="canvas-toolbar-spacer" aria-hidden="true" />
          <div
            className="canvas-tool-group"
            role="group"
            aria-label={t("Canvas display")}
          >
            <Button
              type="button"
              iconOnly
              icon={<MapIcon />}
              aria-pressed={minimap}
              onClick={() => setMinimap(!minimap)}
            >
              {t("Show minimap")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={fullscreen ? <Minimize /> : <Maximize />}
              onClick={() => {
                if (fullscreen) void document.exitFullscreen();
                else if (root.current?.requestFullscreen)
                  void (root.current.closest(".graph-panel") ?? root.current)
                    .requestFullscreen()
                    .catch(() =>
                      setError("Fullscreen is unavailable in this browser."),
                    );
                else setError("Fullscreen is unavailable in this browser.");
              }}
            >
              {t(fullscreen ? "Exit fullscreen" : "Fullscreen canvas")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<Keyboard />}
              onClick={() => setShortcuts(!shortcuts)}
            >
              {t("Keyboard shortcuts")}
            </Button>
          </div>
        </div>
        {panelActions && (
          <div
            className="canvas-tool-group canvas-panel-actions"
            role="group"
            aria-label={t("Canvas panels")}
          >
            {panelActions}
          </div>
        )}
        <Button
          type="button"
          iconOnly={!wideToolbar}
          className="primary canvas-add-step"
          icon={<Plus />}
          disabled={!editable}
          aria-expanded={palette}
          onClick={() => {
            setPalette(!palette);
            setSearch(false);
            setTools(false);
          }}
        >
          {t("Add step")}
        </Button>
      </div>
      {error && !deleting && <MessageBar role="alert">{t(error)}</MessageBar>}
      <CanvasTools
        entry={definition.entry}
        revision={layoutRevision}
        selected={focusedStep}
        view={view}
        onViewChange={setView}
        obscured={!!editing || overlayOpen}
        arranging={arranging}
        editable={editable}
        onArrange={() => {
          if (!editable || arranging) return;
          const snapshot = documentValue;
          const request = ++arrangeRequest.current;
          setArranging(true);
          setError("");
          void arrangeExperienceNodes(
            definition,
            getNodes().filter((node) => !node.parentId),
            connectorByCall,
          )
            .then((arranged) => realApiLayoutPositions(arranged, connectors))
            .then((arranged) => {
              if (
                request !== arrangeRequest.current ||
                !currentEditable.current
              )
                return;
              if (currentDocument.current !== snapshot) {
                setError("The menu changed while arranging. Try again.");
                return;
              }
              const positions = { ...snapshot.canvas.positions, ...arranged };
              const changed = Object.entries(arranged).some(
                ([id, point]) =>
                  point.x !== snapshot.canvas.positions[id]?.x ||
                  point.y !== snapshot.canvas.positions[id]?.y,
              );
              if (changed) {
                emittedPositions.current = positions;
                onChange({
                  ...snapshot,
                  canvas: { ...snapshot.canvas, positions },
                });
                setNodes((items) =>
                  items.map((node) => ({
                    ...node,
                    position: positions[node.id]!,
                  })),
                );
              }
              setStepLinksOpen({ incoming: false, outgoing: false });
              setInspectedConnection(null);
              setSelectedEdges([]);
              setView("all");
              setLayoutRevision((value) => value + 1);
            })
            .catch(() => {
              if (request === arrangeRequest.current)
                setError(
                  "Could not arrange the canvas. Your layout has not changed.",
                );
            })
            .finally(() => {
              if (request === arrangeRequest.current) setArranging(false);
            });
        }}
        onReset={() => {
          const levels = new Map(
            orderedNodes.map(({ id, depth }) => [id, depth]),
          );
          const nextY = new Map<number, number>();
          const positions = {
            ...canvas.positions,
            ...Object.fromEntries(
              nodes.map((node) => {
                const level = levels.get(node.id) ?? levels.size;
                const y = nextY.get(level) ?? 50;
                nextY.set(level, y + (node.measured?.height ?? 192) + 32);
                return [node.id, { x: level * 290, y }];
              }),
            ),
          };
          setNodes((items) =>
            items.map((node) => ({ ...node, position: positions[node.id]! })),
          );
          setLayoutRevision((value) => value + 1);
          if (editable) {
            emittedPositions.current = positions;
            onChange({ ...documentValue, canvas: { ...canvas, positions } });
          }
        }}
      />
      <ReactFlow
        proOptions={{ hideAttribution: true }}
        nodes={displayedNodes}
        edges={renderedEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onMoveStart={(event) => {
          if (event) setView("manual");
        }}
        onNodesChange={move}
        onNodeDragStart={(_, node) => {
          if (definition.nodes[node.id] && selection.length <= 1)
            onSelect(node.id);
        }}
        onNodeDragStop={(_, node, moved) => {
          if (!editable) return;
          const next = positions();
          for (const item of [...moved, node]) {
            if (definition.nodes[item.id] && !item.parentId)
              next[item.id] = item.position;
            else if (connectors.some((connector) => connector.id === item.id))
              Object.assign(
                next,
                realApiLayoutPositions(
                  { [item.id]: item.position },
                  connectors,
                ),
              );
          }
          emittedPositions.current = next;
          onChange({
            ...documentValue,
            canvas: { ...canvas, positions: next },
          });
        }}
        onNodeClick={(event, node) => {
          if (!definition.nodes[node.id]) return;
          setContext(null);
          setTools(false);
          setSelectedEdges([]);
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
            setInspectedConnection(null);
            showStepLinks();
            onSelect(node.id);
          }
        }}
        onNodeDoubleClick={(event, node) => {
          event.stopPropagation();
          if (definition.nodes[node.id]) edit(node.id);
        }}
        onDragOver={(event) => {
          if (editable) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          const kind = event.dataTransfer.getData("application/servinexa-step");
          if (["menu", "collect", "decision", "action", "end"].includes(kind))
            addStep(
              kind as FlowStep["type"],
              screenToFlowPosition({ x: event.clientX, y: event.clientY }),
            );
        }}
        onPaneClick={() => {
          setContext(null);
          setTools(false);
          setSelection([]);
          setNodes((items) =>
            items.map((node) => ({ ...node, selected: false })),
          );
          setInspectedConnection(null);
          setSelectedEdges([]);
          setStepLinksOpen({ incoming: false, outgoing: false });
        }}
        onPaneContextMenu={(event) => {
          event.preventDefault();
          const bounds = root
            .current!.querySelector(".react-flow")!
            .getBoundingClientRect();
          setContext({
            x: Math.max(
              0,
              Math.min(event.clientX - bounds.x, bounds.width - 225),
            ),
            y: Math.max(
              0,
              Math.min(event.clientY - bounds.y, bounds.height - 230),
            ),
          });
        }}
        onNodeContextMenu={(event, node) => {
          event.preventDefault();
          if (!definition.nodes[node.id]) return;
          onSelect(node.id);
          setInspectedConnection(null);
          setSelectedEdges([]);
          showStepLinks();
          setSelection([node.id]);
          const bounds = root
            .current!.querySelector(".react-flow")!
            .getBoundingClientRect();
          setContext({
            node: node.id,
            x: Math.max(
              0,
              Math.min(event.clientX - bounds.x, bounds.width - 225),
            ),
            y: Math.max(
              0,
              Math.min(event.clientY - bounds.y, bounds.height - 230),
            ),
          });
        }}
        onEdgeClick={(event, edge) => {
          if (edge.data?.apiCalls) {
            if (edge.data.showApiLabel) (edge.data.onInspect as () => void)();
            return;
          }
          setNodes((items) =>
            items.map((node) => ({ ...node, selected: false })),
          );
          setSelection([]);
          setSelectedEdges((previous) =>
            event.shiftKey || event.metaKey || event.ctrlKey
              ? [...new Set([...previous, edge.id])]
              : [edge.id],
          );
        }}
        onSelectionChange={selectionChanged}
        nodesDraggable={editable}
        nodeDragThreshold={1}
        nodesConnectable={editable}
        onConnect={(connection: Connection) =>
          run(() => {
            if (editable && connection.sourceHandle)
              onChange(
                connectStep(
                  documentValue,
                  connection.source,
                  connection.sourceHandle,
                  connection.target,
                ),
              );
          })
        }
        edgesReconnectable={editable}
        onReconnect={(edge, connection) =>
          run(() => {
            if (!editable) return;
            if (connection.source !== edge.source)
              throw new Error("Reconnect the destination end of this route.");
            let next = documentValue;
            for (const route of (edge.data?.routes as string[]) ?? [])
              next = connectStep(next, edge.source, route, connection.target);
            onChange(next);
          })
        }
        onEdgesDelete={(removed) =>
          run(() => {
            if (!editable) return;
            let next = documentValue;
            for (const edge of removed)
              for (const route of (edge.data?.routes as string[]) ?? [])
                next = connectStep(next, edge.source, route, null);
            onChange(next);
          })
        }
        deleteKeyCode={null}
        snapToGrid={snap}
        snapGrid={[20, 20]}
        selectionOnDrag={!hand}
        selectionMode={SelectionMode.Partial}
        panOnDrag={hand ? true : [1, 2]}
        panActivationKeyCode="Space"
        panOnScroll
        zoomOnScroll={false}
        zoomOnPinch
        zoomActivationKeyCode={["Meta", "Control"]}
        multiSelectionKeyCode={["Meta", "Control", "Shift"]}
        minZoom={0.01}
        maxZoom={2}
        ariaLabelConfig={{
          "controls.ariaLabel": t("Canvas controls"),
          "controls.zoomIn.ariaLabel": t("Zoom in"),
          "controls.zoomOut.ariaLabel": t("Zoom out"),
          "controls.fitView.ariaLabel": t("Fit view"),
          "minimap.ariaLabel": t("Menu overview"),
        }}
      >
        <Background />
        {minimap && (
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) =>
              node.id === definition.entry ? "#6554d9" : "#c5bdf6"
            }
          />
        )}
        {!editing && !overlayOpen && (
          <Panel
            position="bottom-center"
            className={`canvas-status-pill${issueCount ? " has-issues" : ""}`}
          >
            {issueCount ? (
              <TriangleAlert aria-hidden="true" size={14} />
            ) : (
              <Check aria-hidden="true" size={14} />
            )}
            {issueCount
              ? t("{0} steps · {1} issues", {
                  0: Object.keys(definition.nodes).length,
                  1: issueCount,
                })
              : t("{0} steps · no issues", {
                  0: Object.keys(definition.nodes).length,
                })}
          </Panel>
        )}
        {/* Selection actions float over the selection on wide canvases
            (approved canvas); narrow canvases keep them in More tools. */}
        {wideToolbar && editable && !editing && !overlayOpen && (
          <>
            <NodeToolbar
              nodeId={selection}
              isVisible={selection.length > 0}
              position={Position.Top}
              offset={10}
              className="canvas-selection-toolbar"
            >
              <div role="toolbar" aria-label={t("Selected step actions")}>
                <Button
                  type="button"
                  iconOnly
                  icon={<Pencil />}
                  disabled={selection.length !== 1}
                  onClick={() => edit(selection[0]!)}
                >
                  {t("Edit selected step")}
                </Button>
                <Button
                  type="button"
                  iconOnly
                  icon={<Copy />}
                  title={t("Duplicate · Ctrl/Cmd+D")}
                  disabled={!selection.length}
                  onClick={duplicate}
                >
                  {t("Duplicate selection")}
                </Button>
                <Button
                  type="button"
                  iconOnly
                  icon={<Trash2 />}
                  disabled={!selection.length}
                  onClick={removeSelection}
                >
                  {t("Delete selection")}
                </Button>
              </div>
            </NodeToolbar>
            {!selection.length && selectedEdges.length > 0 && (
              <Panel position="top-center" className="canvas-selection-toolbar">
                <div role="toolbar" aria-label={t("Selected route actions")}>
                  <Button
                    type="button"
                    iconOnly
                    icon={<Trash2 />}
                    disabled={false}
                    onClick={removeSelection}
                  >
                    {t("Delete selection")}
                  </Button>
                </div>
              </Panel>
            )}
          </>
        )}
        {palette && (
          <Panel
            position="top-left"
            className="canvas-palette"
            role="dialog"
            aria-label={t("Add step")}
          >
            <header>
              <h3>{t("Add step")}</h3>
              <Button
                type="button"
                className="icon-button"
                icon={<X />}
                onClick={() => setPalette(false)}
              >
                {t("Close step palette")}
              </Button>
            </header>
            {stepTypes.map(([kind, label, Icon]) => (
              <Button
                key={kind}
                type="button"
                draggable={editable}
                onDragStart={(event) => {
                  event.dataTransfer.setData(
                    "application/servinexa-step",
                    kind,
                  );
                  event.dataTransfer.effectAllowed = "copy";
                }}
                icon={<Icon />}
                disabled={
                  kind === "action" &&
                  !Object.keys(definition.capability_refs).length
                }
                title={
                  kind === "action" &&
                  !Object.keys(definition.capability_refs).length
                    ? t(
                        "Configure an API capability before adding an API step.",
                      )
                    : undefined
                }
                onClick={() => addStep(kind)}
              >
                {t(label)}
              </Button>
            ))}
          </Panel>
        )}
        {context && (
          <Panel
            position="top-left"
            className="canvas-context-menu"
            style={{ left: context.x, top: context.y }}
            role="group"
            aria-label={t("Canvas context actions")}
          >
            {context.node ? (
              <>
                <Button
                  type="button"
                  icon={<Pencil />}
                  disabled={!editable}
                  onClick={() => {
                    edit(context.node!);
                    setContext(null);
                  }}
                >
                  {t("Edit selected step")}
                </Button>
                <Button
                  type="button"
                  icon={<Copy />}
                  onClick={() => {
                    copy();
                    setContext(null);
                  }}
                >
                  {t("Copy selection")}
                </Button>
                <Button
                  type="button"
                  icon={<Copy />}
                  disabled={!editable}
                  onClick={() => {
                    duplicate();
                    setContext(null);
                  }}
                >
                  {t("Duplicate selection")}
                </Button>
                <Button
                  type="button"
                  icon={<Trash2 />}
                  className="secondary danger"
                  disabled={!editable}
                  onClick={() => {
                    setDeleting([context.node!]);
                    setContext(null);
                  }}
                >
                  {t("Delete selection")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  icon={<Plus />}
                  disabled={!editable}
                  onClick={() => {
                    setPalette(true);
                    setContext(null);
                  }}
                >
                  {t("Add step")}
                </Button>
                <Button
                  type="button"
                  icon={<Copy />}
                  disabled={!editable || !clipboard.current}
                  onClick={() => {
                    paste();
                    setContext(null);
                  }}
                >
                  {t("Paste selection")}
                </Button>
                <Button
                  type="button"
                  icon={<Focus />}
                  onClick={() => {
                    setView("all");
                    void fitView({ padding: 0.2 });
                    setContext(null);
                  }}
                >
                  {t("Show all menus")}
                </Button>
              </>
            )}
          </Panel>
        )}
        {search && (
          <Panel
            position="top-left"
            className="canvas-search nowheel nodrag nopan"
            role="search"
            aria-label={t("Search steps")}
          >
            <Input
              autoFocus
              aria-label={t("Search steps")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="canvas-search-results">
              {cards
                .filter((node) =>
                  `${node.data.name} ${node.data.message}`
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((node) => (
                  <Button
                    key={node.id}
                    type="button"
                    icon={<Focus />}
                    onClick={() => {
                      selectStep(node.id);
                      focus([node.id]);
                      setSearch(false);
                    }}
                  >
                    {node.data.name}
                  </Button>
                ))}
              {!cards.some((node) =>
                `${node.data.name} ${node.data.message}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              ) && <p>{t("No matching steps.")}</p>}
            </div>
          </Panel>
        )}
        {(incomingVisible || outgoingVisible) && (
          <Panel
            position="top-right"
            className={`canvas-step-links-panels nowheel nodrag nopan${minimap ? " has-minimap" : ""}`}
            style={{ pointerEvents: "none" }}
          >
            {(["incoming", "outgoing"] as const).map((direction) => {
              if (
                direction === "incoming" ? !incomingVisible : !outgoingVisible
              )
                return null;
              const stepLinks = direction === "outgoing" ? outgoing : incoming;
              return (
                <section
                  key={direction}
                  id={`${stepLinksId}-${direction}`}
                  className={`canvas-step-links-panel canvas-${direction}-panel`}
                  role="region"
                  aria-label={t(
                    direction === "outgoing"
                      ? "Outgoing steps"
                      : "Incoming steps",
                  )}
                >
                  <header>
                    <div className="canvas-step-links-heading">
                      <div className="canvas-step-links-title">
                        <h3>
                          {t(
                            direction === "outgoing"
                              ? "Outgoing steps"
                              : "Incoming steps",
                          )}
                        </h3>
                        <span
                          className={`canvas-step-links-count canvas-${direction}-count`}
                          aria-hidden="true"
                        >
                          {stepLinks.length}
                        </span>
                      </div>
                      <p title={stepNames.get(focusedStep)}>
                        {stepNames.get(focusedStep)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      iconOnly
                      className="icon-button"
                      icon={<X />}
                      onClick={() => {
                        setStepLinksOpen((open) => ({
                          ...open,
                          [direction]: false,
                        }));
                        root.current?.focus({ preventScroll: true });
                      }}
                    >
                      {t(
                        direction === "outgoing"
                          ? "Close outgoing steps"
                          : "Close incoming steps",
                      )}
                    </Button>
                  </header>
                  <ul
                    className={`canvas-step-links-list canvas-${direction}-list`}
                  >
                    {stepLinks.map((edge) => {
                      const destination =
                        direction === "outgoing" ? edge.target : edge.source;
                      const [, , StepIcon] = stepTypes.find(
                        ([kind]) => kind === definition.nodes[destination].type,
                      )!;
                      const label = t(
                        direction === "outgoing"
                          ? "To {0}: {1}"
                          : "From {0}: {1}",
                        { 0: stepNames.get(destination), 1: edge.label },
                      );
                      return (
                        <li key={edge.id}>
                          <button
                            type="button"
                            className={`canvas-step-links-link canvas-${direction}-link`}
                            aria-label={label}
                            title={`${label} (${destination})`}
                            onClick={() =>
                              inspectConnection(
                                edge.source,
                                edge.target,
                                edge.id,
                                destination,
                                direction,
                              )
                            }
                          >
                            <StepIcon aria-hidden="true" />
                            <span className="canvas-step-links-name">
                              {stepNames.get(destination)}
                            </span>
                            <span
                              className={`canvas-step-links-route canvas-${direction}-route${edge.className?.split(" ").includes("canonical-failure-edge") ? " is-failure" : ""}`}
                            >
                              {edge.label}
                            </span>
                            <ArrowUpRight aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </Panel>
        )}
        {editing && definition.nodes[editing] && (
          <Panel
            position="top-right"
            className="canvas-editor-panel"
            inert={!editable}
          >
            <CanvasStepEditor
              key={editing}
              document={documentValue}
              id={editing}
              onApply={onChange}
              closeRequest={editorClose}
              onClose={() => {
                setEditing(null);
                root.current?.focus({ preventScroll: true });
              }}
            />
          </Panel>
        )}
      </ReactFlow>
      {deleting && (
        <Modal
          busy={false}
          aria-label={t("Delete selected steps")}
          onClose={() => setDeleting(null)}
        >
          <h2>{t("Delete selected steps")}</h2>
          {error && <MessageBar role="alert">{t(error)}</MessageBar>}
          <p>
            {t(
              "Remove {0} step(s) from this working canvas? You can undo this change.",
              { 0: deleting.length },
            )}
          </p>
          <div className="dialog-actions">
            <Button
              type="button"
              icon={<X />}
              onClick={() => setDeleting(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              className="secondary danger"
              icon={<Trash2 />}
              onClick={() =>
                run(() => {
                  const next = deleteCanvasSteps(documentValue, deleting);
                  onChange(next);
                  setEditing(null);
                  setDeleting(null);
                  setSelection([]);
                  onSelect(canvasDefinition(next).entry);
                })
              }
            >
              {t("Delete steps")}
            </Button>
          </div>
        </Modal>
      )}
      {shortcuts && (
        <Modal
          busy={false}
          aria-label={t("Keyboard shortcuts")}
          onClose={() => setShortcuts(false)}
        >
          <h2>{t("Keyboard shortcuts")}</h2>
          <p>
            {t(
              "Shortcuts apply while the canvas is focused, never while typing in a field.",
            )}
          </p>
          <dl className="canvas-shortcuts">
            <dt>V / H</dt>
            <dd>
              {t("Select tool")} / {t("Hand tool")}
            </dd>
            <dt>Space</dt>
            <dd>{t("Pan canvas")}</dd>
            <dt>Ctrl/Cmd + Z</dt>
            <dd>{t("Undo canvas change")}</dd>
            <dt>Ctrl/Cmd + Shift + Z</dt>
            <dd>{t("Redo canvas change")}</dd>
            <dt>Ctrl/Cmd + D</dt>
            <dd>{t("Duplicate selection")}</dd>
            <dt>Ctrl/Cmd + C / V</dt>
            <dd>
              {t("Copy selection")} / {t("Paste selection")}
            </dd>
            <dt>Ctrl/Cmd + A</dt>
            <dd>{t("Select all steps")}</dd>
            <dt>Ctrl/Cmd + F</dt>
            <dd>{t("Search steps")}</dd>
            <dt>0 / 1</dt>
            <dd>{t("Fit view")} / 100%</dd>
            <dt>Delete</dt>
            <dd>{t("Delete selection")}</dd>
          </dl>
          <div className="dialog-actions">
            <Button
              type="button"
              icon={<X />}
              onClick={() => setShortcuts(false)}
            >
              {t("Close")}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
