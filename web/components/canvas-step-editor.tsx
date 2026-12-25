"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Check, Flag, Plus, RotateCcw, Trash2, X } from "lucide-react";
import {
  cloneJson,
  canonicalJson,
  navigationFor,
  supportsHistory,
  type ExperienceDocument,
  type ExperienceNode,
  type VariableDefinition,
} from "@servinexa/contracts";
import {
  Button,
  Input,
  Label,
  MessageBar,
  Modal,
  Select,
  Textarea,
} from "./ui";
import JsonEditor from "./json-editor";
import ApiRouting from "./api-routing";
import { ChoiceVariables } from "./shared-variables";
import {
  canvasDefinition,
  changeCanvasStepType,
  editCanvas,
} from "../lib/canvas-editing";
import { orderExperienceNodes } from "../lib/canvas-layout";
import { integrationLabel } from "../lib/menu";
import { useLocale } from "../lib/i18n";
import NodeOptions, {
  ChoiceCondition,
  NodeScalarInput,
  capabilityFor,
  defaultScalar,
} from "./node-options";

export default function CanvasStepEditor({
  document,
  id,
  onApply,
  onClose,
  closeRequest,
}: {
  document: ExperienceDocument;
  id: string;
  onApply: (value: ExperienceDocument) => void;
  onClose: () => void;
  /** Receives this editor's guarded close, for Escape handled outside it. */
  closeRequest?: { current: (() => void) | null };
}) {
  const { t } = useLocale();
  const editorId = useId();
  const [tab, setTab] = useState("content");
  const [expandedChoice, setExpandedChoice] = useState(0);
  const tabs = [
    { key: "content", label: "Content" },
    { key: "behaviour", label: "Behaviour" },
    { key: "advanced", label: "Advanced" },
  ];
  const sourceDefinition = canvasDefinition(document);
  const [additionalVariables, setAdditionalVariables] = useState<
    Record<string, VariableDefinition>
  >({});
  const [pendingType, setPendingType] = useState<ExperienceNode["type"] | null>(
    null,
  );
  const [node, setNode] = useState<ExperienceNode>(() =>
    cloneJson(sourceDefinition.nodes[id]!),
  );
  const definition: ReturnType<typeof canvasDefinition> = {
    ...sourceDefinition,
    schema_version: Object.values(additionalVariables).some(
      (variable) => variable.type === "array",
    )
      ? "1.3"
      : sourceDefinition.schema_version === "1.0" && node.type === "action"
        ? "1.1"
        : sourceDefinition.schema_version,
    variables: { ...additionalVariables, ...sourceDefinition.variables },
  };
  const workingDocument = () => ({
    ...document,
    definition: canonicalJson(definition),
  });
  const [name, setName] = useState(() =>
    integrationLabel(
      id,
      document.canvas.names[id],
      t("Step {0}", {
        0:
          orderExperienceNodes(definition).findIndex((step) => step.id === id) +
          1,
      }),
    ),
  );
  const [message, setMessage] = useState(
    "message" in node ? (definition.messages[node.message] ?? "") : "",
  );
  const [error, setError] = useState("");
  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>(
    {},
  );
  const invalid = Object.values(invalidFields).some(Boolean);
  const setValidity = useCallback((field: string, valid: boolean) => {
    setInvalidFields((current) =>
      (current[field] ?? false) === !valid
        ? current
        : { ...current, [field]: !valid },
    );
  }, []);
  // What the editor opened with, to tell whether closing loses edits.
  let editState: string;
  try {
    editState = canonicalJson(
      { node, name, message, additionalVariables },
      false,
    );
  } catch {
    // Content that cannot be encoded is treated as an unapplied edit.
    editState = "unencodable";
  }
  const [openedState] = useState(editState);
  const [discardOpen, setDiscardOpen] = useState(false);
  // Child editors that stage input before applying it report here, one
  // key each, so a clean child cannot clear another child's edits.
  const [stagedFields, setStagedFields] = useState<Record<string, boolean>>({});
  const stagedDirty = Object.values(stagedFields).some(Boolean);
  const setStaged = useCallback((field: string, dirty: boolean) => {
    setStagedFields((current) =>
      (current[field] ?? false) === dirty
        ? current
        : { ...current, [field]: dirty },
    );
  }, []);
  const requestClose = () => {
    // Invalid fields (such as unparsable Step configuration JSON) hold edits
    // that never reached the snapshot, so they also need confirmation.
    if (editState !== openedState || invalid || stagedDirty)
      setDiscardOpen(true);
    else onClose();
  };
  useLayoutEffect(() => {
    if (!closeRequest) return;
    closeRequest.current = requestClose;
    return () => {
      closeRequest.current = null;
    };
  });
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const editor = form.current?.closest<HTMLElement>(".canvas-step-editor");
    if (!editor) return;
    const fit = () => {
      const viewport = window.visualViewport;
      const bottom = viewport
        ? viewport.offsetTop + viewport.height
        : window.innerHeight;
      editor.style.maxHeight = `${Math.max(0, bottom - Math.max(0, editor.getBoundingClientRect().top) - 12)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(window.document.body);
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, true);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit, true);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, []);
  useEffect(() => {
    form.current
      ?.querySelector<HTMLInputElement>("input")
      ?.focus({ preventScroll: true });
  }, []);
  const targets = orderExperienceNodes(definition).map(({ id: target }) => (
    <option value={target} key={target}>
      {document.canvas.names[target] || target}
    </option>
  ));
  const scalarVariables = Object.keys(definition.variables).filter(
    (variable) => definition.variables[variable]!.type !== "array",
  );
  const variableOptions = scalarVariables.map((variable) => (
    <option key={variable}>{variable}</option>
  ));
  const navigation = navigationFor(
    {
      ...definition,
      nodes: { ...definition.nodes, [id]: node },
    },
    id,
  );
  const submit = (makeEntry = false) => {
    if (invalid || pendingType) return;
    try {
      const next = editCanvas(workingDocument(), (value) => {
        const updated = cloneJson(node);
        if (updated.type === "menu")
          updated.choices.sort((left, right) =>
            left.id.localeCompare(right.id, "en", { numeric: true }),
          );
        if (
          ("navigation" in updated && updated.navigation) ||
          (updated.type === "menu" &&
            updated.choices.some(
              (choice) => choice.assign || choice.assign_from || choice.when,
            )) ||
          (updated.type === "action" && updated.routing)
        ) {
          if (!supportsHistory(value.schema_version)) {
            value.navigation = { history_return: true, main_menu_return: true };
            value.schema_version = "1.2";
          }
        }
        if ("message" in updated) {
          if (
            Object.entries(value.nodes).some(
              ([key, other]) =>
                key !== id &&
                "message" in other &&
                other.message === updated.message,
            )
          ) {
            let index = 1;
            while (Object.hasOwn(value.messages, `message_${index}`)) index++;
            updated.message = `message_${index}`;
          }
          value.messages[updated.message] = message;
        }
        value.nodes[id] = updated;
        if (makeEntry) value.entry = id;
      });
      onApply({
        ...next,
        canvas: {
          ...next.canvas,
          names: { ...next.canvas.names, [id]: name.trim() || id },
        },
      });
      onClose();
    } catch {
      setError(
        "Check this step's choices, variables and routes before applying.",
      );
    }
  };
  const typeLabels: Record<ExperienceNode["type"], string> = {
    menu: "Menu",
    collect: "Collect an answer",
    decision: "Decision",
    action: "API action",
    end: "End session",
  };
  // Header chip (approved canvas): MENU, COLLECT, DECISION, API, END.
  const chipLabels: Record<ExperienceNode["type"], string> = {
    menu: "Menu",
    collect: "Collect",
    decision: "Decision",
    action: "API",
    end: "End",
  };
  function keepCurrentType() {
    setPendingType(null);
    setError("");
    // Return focus to the control that opened the confirmation.
    setTimeout(() =>
      window.document.getElementById(`${editorId}-type`)?.focus(),
    );
  }
  function confirmTypeChange() {
    if (!pendingType) return;
    try {
      const changed = changeCanvasStepType(
        workingDocument(),
        id,
        pendingType,
        t("Continue"),
      );
      const changedDefinition = canvasDefinition(changed);
      const replacement = cloneJson(changedDefinition.nodes[id]!);
      if (
        (node.type === "menu" || node.type === "collect") &&
        (replacement.type === "menu" || replacement.type === "collect") &&
        node.navigation
      )
        replacement.navigation = cloneJson(node.navigation);
      if (node.type === "decision" && !message) setMessage(name);
      setAdditionalVariables(
        Object.fromEntries(
          Object.entries(changedDefinition.variables).filter(
            ([key]) => !Object.hasOwn(sourceDefinition.variables, key),
          ),
        ),
      );
      setNode(replacement);
      setPendingType(null);
      setInvalidFields({});
      setExpandedChoice(0);
      setError("");
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Check this step's choices, variables and routes before applying.",
      );
    }
  }
  return (
    <section
      className="canvas-step-editor studio-properties nodrag nopan nowheel"
      role="dialog"
      aria-modal="false"
      aria-label={t("Edit step")}
      onKeyDown={(event) => {
        event.stopPropagation();
        // Keys from the type-change dialog bubble here through the React
        // portal; that dialog handles its own Escape.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.key === "Escape") {
          event.preventDefault();
          requestClose();
        }
      }}
    >
      <header>
        <h3 className="canvas-step-title">
          <span className={`step-type-chip step-type-chip--${node.type}`}>
            {t(chipLabels[node.type])}
          </span>
          <span>
            {t("Edit step")}
            <span aria-hidden="true"> · </span>
            <span className="sr-only">: </span>
            <span className="canvas-step-id">{id}</span>
          </span>
        </h3>
        <div className="canvas-step-header-actions">
          <Button
            type="button"
            iconOnly
            className="secondary"
            icon={<Flag />}
            disabled={definition.entry === id || invalid || !!pendingType}
            onClick={() => submit(true)}
          >
            {t("Set as entry step")}
          </Button>
          <Button
            type="button"
            className="icon-button"
            icon={<X />}
            onClick={requestClose}
          >
            {t("Close step editor")}
          </Button>
        </div>
      </header>
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div
          className="studio-properties-tabs"
          role="tablist"
          aria-label={t("Step editor sections")}
        >
          {tabs.map(({ key, label }, index) => (
            <Button
              key={key}
              type="button"
              id={`${editorId}-${key}-tab`}
              role="tab"
              aria-selected={tab === key}
              aria-controls={`${editorId}-${key}-panel`}
              tabIndex={tab === key ? 0 : -1}
              onClick={() => setTab(key)}
              onKeyDown={(event) => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? tabs.length - 1
                      : (index +
                          (event.key === "ArrowRight" ? 1 : -1) +
                          tabs.length) %
                        tabs.length;
                setTab(tabs[next]!.key);
                window.document
                  .getElementById(`${editorId}-${tabs[next]!.key}-tab`)
                  ?.focus();
              }}
            >
              {t(label)}
            </Button>
          ))}
        </div>
        <div className="canvas-step-fields">
          {pendingType && (
            <Modal
              busy={false}
              onClose={keepCurrentType}
              aria-labelledby={`${editorId}-type-title`}
              aria-describedby={`${editorId}-type-description`}
            >
              <h2 id={`${editorId}-type-title`}>{t("Change node type?")}</h2>
              <dl className="details-list publish-summary">
                <div>
                  <dt>{t("Step name")}</dt>
                  <dd>{name || id}</dd>
                </div>
                <div>
                  <dt>{t("Current type")}</dt>
                  <dd>{t(typeLabels[node.type])}</dd>
                </div>
                <div>
                  <dt>{t("New type")}</dt>
                  <dd>{t(typeLabels[pendingType])}</dd>
                </div>
              </dl>
              <p id={`${editorId}-type-description`}>
                {t(
                  "Changing type replaces choices, conditions, API mappings and other type-specific settings. Incoming connections, step name, message and position are kept where compatible. Review the new outgoing routes before applying.",
                )}
              </p>
              {error && (
                <div className="inline-error" role="alert">
                  {t(error)}
                </div>
              )}
              <div className="dialog-actions">
                <Button
                  type="button"
                  className="secondary"
                  onClick={keepCurrentType}
                >
                  {t("Keep current type")}
                </Button>
                <Button
                  type="button"
                  className="primary"
                  onClick={confirmTypeChange}
                >
                  {t("Change node type")}
                </Button>
              </div>
            </Modal>
          )}
          {discardOpen && (
            <Modal
              busy={false}
              onClose={() => setDiscardOpen(false)}
              aria-labelledby={`${editorId}-discard-title`}
              aria-describedby={`${editorId}-discard-description`}
            >
              <h2 id={`${editorId}-discard-title`}>
                {t("Discard unapplied changes?")}
              </h2>
              <p id={`${editorId}-discard-description`}>
                {t(
                  "This step has edits you have not applied. Closing the editor discards them.",
                )}
              </p>
              <div className="dialog-actions">
                <Button
                  type="button"
                  className="secondary"
                  onClick={() => setDiscardOpen(false)}
                >
                  {t("Keep editing")}
                </Button>
                <Button
                  type="button"
                  className="secondary danger"
                  onClick={() => {
                    setDiscardOpen(false);
                    onClose();
                  }}
                >
                  {t("Discard changes")}
                </Button>
              </div>
            </Modal>
          )}
          {error && !pendingType && (
            <MessageBar role="alert">{t(error)}</MessageBar>
          )}
          <div
            className="canvas-step-tab"
            role="tabpanel"
            id={`${editorId}-content-panel`}
            aria-labelledby={`${editorId}-content-tab`}
            hidden={tab !== "content"}
          >
            <Label>
              {t("Step name")}
              <Input
                aria-label={t("Step name")}
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </Label>
            <Label>
              {t("Node type")}
              <Select
                id={`${editorId}-type`}
                aria-label={t("Node type")}
                value={pendingType ?? node.type}
                onChange={(event) => {
                  const kind = event.target.value as ExperienceNode["type"];
                  setPendingType(kind === node.type ? null : kind);
                  setError("");
                }}
              >
                {(
                  [
                    ["menu", "Menu"],
                    ["collect", "Collect an answer"],
                    ["decision", "Decision"],
                    ["action", "API action"],
                    ["end", "End session"],
                  ] as const
                ).map(([kind, label]) => (
                  <option
                    key={kind}
                    value={kind}
                    disabled={
                      (definition.navigation.goodbye_target === id &&
                        kind !== "end") ||
                      (kind === "action" &&
                        !Object.keys(definition.capability_refs).length)
                    }
                  >
                    {t(label)}
                  </option>
                ))}
              </Select>
            </Label>
            {definition.navigation.goodbye_target === id && (
              <p className="muted small">
                {t(
                  "Choose another shared Goodbye step before changing its type.",
                )}
              </p>
            )}
            {!Object.keys(definition.capability_refs).length && (
              <p className="muted small">
                {t("Configure an API in Connections to use an API action.")}
              </p>
            )}
            {"message" in node && (
              <Label>
                {t("Step message")}
                <Textarea
                  aria-label={t("Step message")}
                  value={message}
                  maxLength={4096}
                  rows={2}
                  onChange={(event) => setMessage(event.target.value)}
                />
              </Label>
            )}
            {node.type === "menu" && node.list && (
              <>
                {(["target", "empty_target"] as const).map((route) => (
                  <Label key={route}>
                    {t(route === "target" ? "Item selected" : "Empty list")}
                    <Select
                      aria-label={t(
                        route === "target" ? "Item selected" : "Empty list",
                      )}
                      value={node.list![route]}
                      onChange={(event) =>
                        setNode({
                          ...node,
                          list: { ...node.list!, [route]: event.target.value },
                        })
                      }
                    >
                      {targets}
                    </Select>
                  </Label>
                ))}
              </>
            )}
            {node.type === "menu" && !node.list && (
              <>
                <h4>{t("Menu choices")}</h4>
                {node.choices.map((choice, index) => (
                  <details
                    key={index}
                    className="canvas-choice-editor"
                    open={expandedChoice === index}
                  >
                    <summary
                      onClick={(event) => {
                        event.preventDefault();
                        setExpandedChoice((current) =>
                          current === index ? -1 : index,
                        );
                      }}
                    >
                      <span className="canvas-choice-key">
                        {choice.id || index + 1}
                      </span>
                      <span className="canvas-choice-caption">
                        {choice.label || t("New choice")}
                      </span>
                    </summary>
                    <fieldset className="canvas-choice-fields">
                      <legend className="sr-only">
                        {t("Choice {0}", { 0: index + 1 })}
                      </legend>
                      <Label>
                        {t("Choice key")}
                        <Input
                          aria-label={t("Choice key")}
                          value={choice.id}
                          maxLength={64}
                          onChange={(event) =>
                            setNode({
                              ...node,
                              choices: node.choices.map((item, i) =>
                                i === index
                                  ? { ...item, id: event.target.value }
                                  : item,
                              ),
                            })
                          }
                        />
                      </Label>
                      <Label>
                        {t("Choice label")}
                        <Input
                          aria-label={t("Choice label")}
                          value={choice.label}
                          maxLength={120}
                          onChange={(event) =>
                            setNode({
                              ...node,
                              choices: node.choices.map((item, i) =>
                                i === index
                                  ? { ...item, label: event.target.value }
                                  : item,
                              ),
                            })
                          }
                        />
                      </Label>
                      <div className="canvas-choice-destination">
                        <Label>
                          {t("Next step")}
                          <Select
                            aria-label={t("Next step")}
                            value={
                              choice.enabled === false
                                ? ""
                                : (choice.target ?? "")
                            }
                            onChange={(event) => {
                              const target = event.target.value;
                              const choices = cloneJson(node.choices);
                              choices[index]!.enabled = !!target;
                              if (target) choices[index]!.target = target;
                              else delete choices[index]!.target;
                              setNode({ ...node, choices });
                            }}
                          >
                            <option value="">{t("Not connected")}</option>
                            {targets}
                          </Select>
                        </Label>
                        <Button
                          type="button"
                          iconOnly
                          className="icon-button danger"
                          icon={<Trash2 />}
                          aria-label={t("Remove choice {0}", { 0: index + 1 })}
                          onClick={() =>
                            setNode({
                              ...node,
                              choices: node.choices.filter(
                                (_, i) => i !== index,
                              ),
                            })
                          }
                        >
                          {t("Remove choice")}
                        </Button>
                      </div>
                      <div className="canvas-choice-bindings">
                        <ChoiceVariables
                          variables={definition.variables}
                          assignments={choice.assign ?? {}}
                          sources={choice.assign_from ?? {}}
                          onDirty={(dirty) =>
                            setStaged(`choice-variable-${index}`, dirty)
                          }
                          onChange={(assignments) => {
                            const choices = cloneJson(node.choices);
                            choices[index]!.assign = assignments;
                            for (const key of Object.keys(assignments))
                              delete choices[index]!.assign_from?.[key];
                            setNode({ ...node, choices });
                          }}
                          onSourcesChange={(sources) => {
                            const choices = cloneJson(node.choices);
                            choices[index]!.assign_from = sources;
                            for (const key of Object.keys(sources))
                              delete choices[index]!.assign?.[key];
                            setNode({ ...node, choices });
                          }}
                        />
                        <ChoiceCondition
                          choice={choice}
                          variables={definition.variables}
                          onChange={(when) => {
                            const choices = cloneJson(node.choices);
                            if (when) choices[index]!.when = when;
                            else delete choices[index]!.when;
                            setNode({ ...node, choices });
                          }}
                          onValidity={(valid) =>
                            setValidity(`choice-${index}`, valid)
                          }
                        />
                      </div>
                    </fieldset>
                  </details>
                ))}
                <Button
                  type="button"
                  icon={<Plus />}
                  disabled={node.choices.length >= 32}
                  onClick={() => {
                    let key = 1;
                    while (
                      node.choices.some(
                        (choice) => choice.id === String(key),
                      ) ||
                      key === 99
                    )
                      key++;
                    setNode({
                      ...node,
                      choices: [
                        ...node.choices,
                        {
                          id: String(key),
                          label: t("New choice"),
                          enabled: false,
                        },
                      ],
                    });
                    setExpandedChoice(node.choices.length);
                  }}
                >
                  {t("Add choice")}
                </Button>
              </>
            )}
            {node.type === "collect" && (
              <>
                <Label>
                  {t("Save answer to variable")}
                  <Select
                    aria-label={t("Save answer to variable")}
                    value={node.variable}
                    onChange={(event) =>
                      setNode({ ...node, variable: event.target.value })
                    }
                  >
                    {variableOptions}
                  </Select>
                </Label>
                <Label>
                  {t("Next step")}
                  <Select
                    aria-label={t("Next step")}
                    value={node.next}
                    onChange={(event) =>
                      setNode({ ...node, next: event.target.value })
                    }
                  >
                    {targets}
                  </Select>
                </Label>
              </>
            )}
            {node.type === "decision" && (
              <>
                {node.cases.map((branch, index) => (
                  <fieldset key={index} className="canvas-choice-fields">
                    <legend>{t("Condition {0}", { 0: index + 1 })}</legend>
                    <Label>
                      {t("Variable")}
                      <Select
                        aria-label={t("Variable")}
                        value={branch.variable}
                        onChange={(event) => {
                          const cases = cloneJson(node.cases);
                          cases[index]!.variable = event.target.value;
                          cases[index]!.value = defaultScalar(
                            definition.variables[event.target.value]!,
                          );
                          setNode({ ...node, cases });
                        }}
                      >
                        {variableOptions}
                      </Select>
                    </Label>
                    <NodeScalarInput
                      key={branch.variable}
                      label={t("Equals")}
                      variable={definition.variables[branch.variable]!}
                      value={branch.value}
                      onChange={(value) =>
                        setNode({
                          ...node,
                          cases: node.cases.map((item, i) =>
                            i === index ? { ...item, value } : item,
                          ),
                        })
                      }
                      onValidity={(valid) =>
                        setValidity(`condition-${index}`, valid)
                      }
                    />
                    <Label>
                      {t("Next step")}
                      <Select
                        aria-label={t("Next step")}
                        value={branch.target}
                        onChange={(event) =>
                          setNode({
                            ...node,
                            cases: node.cases.map((item, i) =>
                              i === index
                                ? { ...item, target: event.target.value }
                                : item,
                            ),
                          })
                        }
                      >
                        {targets}
                      </Select>
                    </Label>
                    <Button
                      type="button"
                      icon={<Trash2 />}
                      className="icon-button danger"
                      aria-label={t("Remove condition {0}", { 0: index + 1 })}
                      onClick={() => {
                        setNode({
                          ...node,
                          cases: node.cases.filter((_, i) => i !== index),
                        });
                      }}
                    >
                      {t("Remove condition")}
                    </Button>
                  </fieldset>
                ))}
                <Button
                  type="button"
                  icon={<Plus />}
                  disabled={!variableOptions.length || node.cases.length >= 32}
                  onClick={() => {
                    const variable = scalarVariables[0]!;
                    const schema = definition.variables[variable]!;
                    setNode({
                      ...node,
                      cases: [
                        ...node.cases,
                        {
                          variable,
                          operator: "equals",
                          value: defaultScalar(schema),
                          target: node.default,
                        },
                      ],
                    });
                  }}
                >
                  {t("Add condition")}
                </Button>
                <Label>
                  {t("Otherwise")}
                  <Select
                    aria-label={t("Otherwise")}
                    value={node.default}
                    onChange={(event) =>
                      setNode({ ...node, default: event.target.value })
                    }
                  >
                    {targets}
                  </Select>
                </Label>
              </>
            )}
            {node.type === "action" && (
              <>
                <p className="muted small">
                  {t(
                    "Select an API configured in Connections, then map its inputs and outputs on this node. Connecting sends no API request.",
                  )}
                </p>
                <Label>
                  {t("API capability")}
                  <Select
                    aria-label={t("API capability")}
                    value={node.capability}
                    onChange={(event) => {
                      const capability = event.target.value;
                      const cap = capabilityFor(
                        definition,
                        document.capabilities,
                        capability,
                      );
                      setNode({
                        ...node,
                        capability,
                        inputs: Object.fromEntries(
                          Object.keys(cap?.inputs.properties ?? {}).flatMap(
                            (field) => {
                              const existing = node.inputs[field];
                              return existing &&
                                Object.hasOwn(definition.variables, existing)
                                ? [[field, existing]]
                                : cap?.inputs.required.includes(field) &&
                                    Object.hasOwn(definition.variables, field)
                                  ? [[field, field]]
                                  : [];
                            },
                          ),
                        ),
                        outputs: Object.fromEntries(
                          Object.keys(cap?.outputs.properties ?? {}).flatMap(
                            (field) => {
                              const existing = node.outputs[field];
                              const type = cap?.outputs.properties[field]?.type;
                              return existing &&
                                definition.variables[existing]?.type === type
                                ? [[field, existing]]
                                : definition.variables[field]?.type === type
                                  ? [[field, field]]
                                  : [];
                            },
                          ),
                        ),
                        confirmation_required:
                          node.confirmation_required ||
                          !!cap?.policy.confirmation_required,
                      });
                    }}
                  >
                    {Object.keys(definition.capability_refs).map((key) => (
                      <option key={key}>{key}</option>
                    ))}
                  </Select>
                </Label>
                {!node.routing && (
                  <Label>
                    {t("Success")}
                    <Select
                      aria-label={t("Success")}
                      value={node.success}
                      onChange={(event) =>
                        setNode({ ...node, success: event.target.value })
                      }
                    >
                      {targets}
                    </Select>
                  </Label>
                )}
                <Label>
                  {t("Failure")}
                  <Select
                    aria-label={t("Failure")}
                    value={node.failure}
                    onChange={(event) =>
                      setNode({ ...node, failure: event.target.value })
                    }
                  >
                    {targets}
                  </Select>
                </Label>
              </>
            )}
          </div>
          <div
            className="canvas-step-tab"
            role="tabpanel"
            id={`${editorId}-behaviour-panel`}
            aria-labelledby={`${editorId}-behaviour-tab`}
            hidden={tab !== "behaviour"}
          >
            <NodeOptions
              key={node.type}
              node={node}
              nodeId={id}
              definition={definition}
              capabilities={document.capabilities}
              onChange={setNode}
              onAddVariable={(variable, schema, updated) => {
                setAdditionalVariables((current) => ({
                  ...current,
                  [variable]: schema,
                }));
                setNode(updated);
              }}
              onValidity={setValidity}
            />
            {node.type === "action" && (
              <details className="canvas-options-section">
                <summary>{t("API-selected next step")}</summary>
                <ApiRouting
                  node={node}
                  definition={definition}
                  capabilities={document.capabilities}
                  names={document.canvas.names}
                  onDirty={(dirty) => setStaged("routing", dirty)}
                  onChange={(routing) => {
                    const updated = cloneJson(node);
                    if (routing) {
                      updated.routing = routing;
                      if (
                        !Object.values(routing.targets).includes(
                          updated.success,
                        )
                      )
                        updated.success = Object.values(routing.targets)[0]!;
                    } else delete updated.routing;
                    setNode(updated);
                  }}
                />
              </details>
            )}
            {(node.type === "menu" || node.type === "collect") && (
              <details className="canvas-options-section">
                <summary>{t("Navigation for this step")}</summary>
                {(["history_return", "main_menu_return", "goodbye"] as const)
                  .filter((key) => id !== definition.entry || key === "goodbye")
                  .map((key) => (
                    <Label className="checkbox-label" key={key}>
                      <Input
                        type="checkbox"
                        checked={
                          key === "goodbye"
                            ? !!navigation.goodbye_target
                            : navigation[key]
                        }
                        disabled={
                          key === "goodbye" &&
                          !definition.navigation.goodbye_target
                        }
                        onChange={(event) =>
                          setNode({
                            ...node,
                            navigation: {
                              ...node.navigation,
                              [key]: event.target.checked,
                            },
                          })
                        }
                      />
                      {t(
                        key === "history_return"
                          ? "0 · Return to the previous screen"
                          : key === "main_menu_return"
                            ? "00 · Return to the main menu"
                            : "99 · Goodbye",
                      )}
                    </Label>
                  ))}
                <Button
                  type="button"
                  icon={<RotateCcw />}
                  disabled={!node.navigation}
                  onClick={() => {
                    const updated = cloneJson(node);
                    delete updated.navigation;
                    setNode(updated);
                  }}
                >
                  {t("Use shared navigation settings")}
                </Button>
              </details>
            )}
            {node.type === "decision" && (
              <p className="muted small">
                {t("Edit conditions and fallback routes in Content.")}
              </p>
            )}
          </div>
          <div
            className="canvas-step-tab"
            role="tabpanel"
            id={`${editorId}-advanced-panel`}
            aria-labelledby={`${editorId}-advanced-tab`}
            hidden={tab !== "advanced"}
          >
            <JsonEditor
              key={node.type}
              canonical
              label={t("Step configuration")}
              value={node}
              onValidityChange={(valid) => setValidity("json", valid)}
              onChange={(value) => {
                const next = editCanvas(workingDocument(), (definition) => {
                  definition.nodes[id] = value as ExperienceNode;
                });
                setNode(canvasDefinition(next).nodes[id]!);
              }}
            />
          </div>
        </div>
        <footer>
          <Button
            type="button"
            className="secondary"
            icon={<X />}
            onClick={requestClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            className="primary"
            icon={<Check />}
            disabled={invalid || !!pendingType}
          >
            {t("Apply step")}
          </Button>
        </footer>
      </form>
    </section>
  );
}
