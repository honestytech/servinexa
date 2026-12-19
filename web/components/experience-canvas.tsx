"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  MiniMap,
  Panel,
  SelectionMode,
  Handle,
  Position,
  MarkerType,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  useViewport,
  useStore,
  type NodeProps,
  type Node,
  type NodeChange,
  type Edge,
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
  ChevronDown,
  ChevronUp,
  Focus,
  RotateCcw,
  Plus,
  Pencil,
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
  },
  "experience"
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
    <div className={`flow-card canonical-node${selected ? " selected" : ""}`}>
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
      <p className="flow-title">{data.message}</p>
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
      {data.choices.length > 3 && (
        <Button
          type="button"
          iconOnly
          className="flow-expand nodrag nopan"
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
const nodeTypes = { experience: ExperienceNode };
type CanvasView = "all" | "routes" | "manual";
function CanvasTools({
  revision,
  selected,
  onReset,
  obscured,
  view,
  onViewChange,
}: {
  revision: number;
  selected: string;
  onReset: () => void;
  obscured: boolean;
  view: CanvasView;
  onViewChange: (view: CanvasView) => void;
}) {
  const { t } = useLocale();
  const initialized = useNodesInitialized();
  const { fitView, getEdges, zoomIn, zoomOut, zoomTo } = useReactFlow();
  const { zoom } = useViewport();
  const fitted = useRef(false);
  const previousRevision = useRef(revision);
  const selection = useRef(selected);
  selection.current = selected;
  const show = useCallback(
    (mode: "all" | "routes" | "selection", selection: string) => {
      const ids = new Set([selection]);
      if (mode === "routes")
        getEdges().forEach((edge) => {
          if (edge.source === selection || edge.target === selection) {
            ids.add(edge.source);
            ids.add(edge.target);
          }
        });
      void fitView({
        padding: 0.2,
        maxZoom: 1,
        ...(mode !== "all" ? { nodes: [...ids].map((id) => ({ id })) } : {}),
      });
    },
    [fitView, getEdges],
  );
  useEffect(() => {
    if (!initialized) return;
    if (fitted.current && previousRevision.current === revision) return;
    const frame = requestAnimationFrame(() => {
      fitted.current = true;
      previousRevision.current = revision;
      show(view === "manual" ? "selection" : view, selection.current);
    });
    return () => cancelAnimationFrame(frame);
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
          aria-pressed={view === "routes"}
          onClick={() => {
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
            onViewChange("manual");
            void zoomTo(1);
          }}
        >
          {t("Zoom to 100 percent")}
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
}: CanvasProps) {
  const { t } = useLocale();
  const definition = canvasDefinition(documentValue);
  const canvas = documentValue.canvas;
  const { fitView, getNodes, screenToFlowPosition, zoomTo } =
    useReactFlow<ExperienceCard>();
  const wideToolbar = useStore((state) => state.width >= 768);
  const root = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<string | null>(startEditing ?? null);
  useEffect(() => {
    onEditingChange(editing !== null);
    return () => onEditingChange(false);
  }, [editing, onEditingChange]);
  const [selection, setSelection] = useState<string[]>([selected]);
  const [view, setView] = useState<CanvasView>("all");
  const pendingSelection = useRef<string[] | null>(null);
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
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
  const [minimap, setMinimap] = useState(false);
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
    ...Object.fromEntries(getNodes().map((node) => [node.id, node.position])),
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
  const focus = (ids: string[]) => {
    setView("manual");
    void fitView({
      nodes: ids.map((id) => ({ id })),
      padding: 0.3,
      maxZoom: 1,
    });
  };
  const edit = (id: string) => {
    if (!editable) return;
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
      .filter((node) => selection.includes(node.id))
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
    emittedPositions.current = next;
    onChange({ ...documentValue, canvas: { ...canvas, positions: next } });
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
  const cards: ExperienceCard[] = orderedNodes
    .filter(
      ({ id }) =>
        id !== definition.navigation.goodbye_target ||
        id === definition.entry ||
        forwardTargets.has(id),
    )
    .map(({ id, depth }, index) => {
      const node = definition.nodes[id]!;
      const navigation = navigationFor(definition, id);
      return {
        id,
        type: "experience",
        position: canvas.positions[id] ?? { x: depth * 290, y: 50 },
        selected: id === selected,
        data: {
          name: integrationLabel(
            id,
            canvas.names[id],
            t("Step {0}", { 0: index + 1 }),
          ),
          kind: node.type,
          routes: stepRoutes(node),
          editable,
          onEdit: () => edit(id),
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
  const [nodes, setNodes, onNodesChange] = useNodesState<ExperienceCard>(
    separateOverlappingNodes(cards),
  );
  const previousPositions = useRef(canvas.positions);
  const previousSelection = useRef(selected);
  const emittedPositions = useRef<CanvasMetadata["positions"] | null>(null);
  const [layoutRevision, setLayoutRevision] = useState(0);
  useEffect(() => {
    const reload = previousPositions.current !== canvas.positions;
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
      return repair ? separateOverlappingNodes(updated) : updated;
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
        data: { routes },
        selected: selectedEdges.includes(`${id}:${routes.join(",")}:${target}`),
        label,
        type: "default",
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
  const move = (changes: NodeChange<ExperienceCard>[]) => {
    onNodesChange(changes);
    if (changes.some((change) => change.type === "dimensions")) {
      setNodes(separateOverlappingNodes);
      setLayoutRevision((value) => value + 1);
    }
    const positions = {
      ...canvas.positions,
      ...Object.fromEntries(nodes.map((node) => [node.id, node.position])),
    };
    for (const change of changes)
      if (
        change.type === "position" &&
        change.position &&
        change.dragging === undefined
      )
        positions[change.id] = change.position;
    if (
      editable &&
      changes.some(
        (change) =>
          change.type === "position" &&
          change.position &&
          change.dragging === undefined,
      )
    ) {
      emittedPositions.current = positions;
      onChange({ ...documentValue, canvas: { ...canvas, positions } });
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
          setEditing(null);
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
        <Button
          type="button"
          iconOnly
          className="primary"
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
        <div className="canvas-tool-group">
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
          <div
            className="canvas-tool-group canvas-mobile-history"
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
          <div
            className="canvas-tool-group"
            role="group"
            aria-label={t("Arrange steps")}
          >
            <Button
              type="button"
              iconOnly
              icon={<AlignStartVertical />}
              disabled={!editable || selection.length < 2}
              onClick={() => align("left")}
            >
              {t("Align left")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<AlignStartHorizontal />}
              disabled={!editable || selection.length < 2}
              onClick={() => align("top")}
            >
              {t("Align top")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<AlignHorizontalDistributeCenter />}
              disabled={!editable || selection.length < 3}
              onClick={() => align("horizontal")}
            >
              {t("Distribute horizontally")}
            </Button>
          </div>
          <div
            className="canvas-tool-group"
            role="group"
            aria-label={t("Canvas display")}
          >
            <Button
              type="button"
              iconOnly
              icon={<Grid3X3 />}
              aria-pressed={snap}
              onClick={() => setSnap(!snap)}
            >
              {t("Snap to grid")}
            </Button>
            <Button
              type="button"
              iconOnly
              icon={<MapIcon />}
              aria-pressed={minimap}
              onClick={() => setMinimap(!minimap)}
            >
              {t("Toggle minimap")}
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
      </div>
      {error && !deleting && <MessageBar role="alert">{t(error)}</MessageBar>}
      <CanvasTools
        revision={layoutRevision}
        selected={selected}
        view={view}
        onViewChange={setView}
        obscured={!!editing || overlayOpen}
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
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onMoveStart={(event) => {
          if (event) setView("manual");
        }}
        onNodesChange={move}
        onNodeDragStart={(_, node) => {
          if (selection.length <= 1) onSelect(node.id);
        }}
        onNodeDragStop={(_, node, moved) => {
          if (!editable) return;
          const positions = {
            ...canvas.positions,
            ...Object.fromEntries(
              nodes.map((item) => [item.id, item.position]),
            ),
          };
          for (const item of moved) positions[item.id] = item.position;
          positions[node.id] = node.position;
          emittedPositions.current = positions;
          onChange({ ...documentValue, canvas: { ...canvas, positions } });
        }}
        onNodeClick={(event, node) => {
          setContext(null);
          setTools(false);
          setSelectedEdges([]);
          if (!event.shiftKey && !event.metaKey && !event.ctrlKey)
            onSelect(node.id);
        }}
        onNodeDoubleClick={(event, node) => {
          event.stopPropagation();
          edit(node.id);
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
          onSelect(node.id);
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
        minZoom={0.1}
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
                      onSelect(node.id);
                      setNodes((items) =>
                        items.map((item) => ({
                          ...item,
                          selected: item.id === node.id,
                        })),
                      );
                      setSelection([node.id]);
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
          <div className="button-row">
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
          <Button
            type="button"
            icon={<X />}
            onClick={() => setShortcuts(false)}
          >
            {t("Close")}
          </Button>
        </Modal>
      )}
    </div>
  );
}
