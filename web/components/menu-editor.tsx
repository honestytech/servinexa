"use client";

import { useLocale } from "../lib/i18n";
import { Badge, Button, Input, Label, Select, Textarea } from "./ui";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Plus, Trash2, SlidersHorizontal, Braces } from "lucide-react";
import {
  generateId,
  hasAutomaticReturn,
  resourceLabels,
  nodeName,
  type Branch,
  type MenuConfig,
  type MenuNode,
} from "../lib/menu";
import { TemplateText } from "./template-text";
import ActionSelect from "./action-select";
import JsonEditor from "./json-editor";
import TechnicalDetails from "./technical-details";

export default function MenuEditor({
  menu,
  selected,
  editable,
  onChange,
  onSelect,
  onJsonValidity,
  actions,
  canonical = false,
  settings,
  selectedTab,
  onTab,
}: {
  menu: MenuConfig;
  selected: string;
  editable: boolean;
  onChange: (menu: MenuConfig) => void;
  onSelect: (id: string) => void;
  onJsonValidity: (key: string, valid: boolean) => void;
  actions?: ReactNode;
  canonical?: boolean;
  settings?: ReactNode;
  selectedTab?: "node" | "settings";
  onTab?: (tab: "node" | "settings") => void;
}) {
  const { t: ui } = useLocale();
  const [localTab, setLocalTab] = useState<"node" | "settings">("node");
  const tab = selectedTab ?? localTab;
  const setTab = (next: "node" | "settings") => {
    setLocalTab(next);
    onTab?.(next);
  };
  const [error, setError] = useState("");
  const choiceGroup = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [selected, tab]);
  const node = menu.nodes[selected];
  const names = resourceLabels(menu.nodes, ui("Unnamed node"));
  const selectTab = (next: "node" | "settings") => {
    setTab(next);
    document.getElementById(`${next}-inspector-tab`)?.focus();
  };
  const updateNode = (next: MenuNode) =>
    onChange({ ...menu, nodes: { ...menu.nodes, [selected]: next } });
  return (
    <section className="editor-panel" aria-labelledby="menu-inspector-title">
      <h2 id="menu-inspector-title" className="sr-only">
        {ui("Menu inspector")}
      </h2>
      <div className="editor-toolbar">
        <div
          className="inspector-tabs"
          role="tablist"
          aria-label={ui("Inspector sections")}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              selectTab(tab === "node" ? "settings" : "node");
            } else if (event.key === "Home" || event.key === "End") {
              event.preventDefault();
              selectTab(event.key === "Home" ? "node" : "settings");
            }
          }}
        >
          <Button
            type="button"
            id="node-inspector-tab"
            role="tab"
            aria-selected={tab === "node"}
            tabIndex={tab === "node" ? 0 : -1}
            aria-controls="node-inspector-panel"
            icon={<SlidersHorizontal size={16} />}
            onClick={() => selectTab("node")}
          >
            {ui("Node")}
          </Button>
          <Button
            type="button"
            id="settings-inspector-tab"
            role="tab"
            aria-selected={tab === "settings"}
            tabIndex={tab === "settings" ? 0 : -1}
            aria-label={ui("Shared settings")}
            aria-controls="settings-inspector-panel"
            icon={<Braces size={16} />}
            onClick={() => selectTab("settings")}
          >
            {ui("Settings")}
          </Button>
        </div>
        {actions}
      </div>
      {error && (
        <div className="inline-error" role="alert">
          {ui(error)}
        </div>
      )}
      {!editable && (
        <div className="read-only">
          {ui("Read-only access · Editing is disabled.")}
        </div>
      )}
      <div
        ref={panel}
        role="tabpanel"
        id={`${tab}-inspector-panel`}
        aria-labelledby={`${tab}-inspector-tab`}
        tabIndex={0}
      >
        {tab === "node" && (
          <Label className="node-picker">
            {ui("Selected node")}
            <Select
              aria-label={ui("Selected node")}
              value={selected}
              onChange={(event) => onSelect(event.target.value)}
            >
              {Object.keys(menu.nodes).map((id) => (
                <option key={id} value={id}>
                  {names[id]}
                  {id === menu.start ? ui(" · entry") : ""}
                </option>
              ))}
            </Select>
          </Label>
        )}
        {tab === "node" && node && (
          <TechnicalDetails
            id={selected}
            label={ui("Node ID")}
            name={names[selected]}
          />
        )}
        <fieldset disabled={!editable} className="editor-fields">
          <legend className="sr-only">
            {tab === "node"
              ? ui("Edit node {0}", { 0: names[selected] })
              : ui("Edit shared menu settings")}
          </legend>
          {tab === "node" ? (
            <>
              {node && (
                <>
                  <Label>
                    {ui("Friendly name")}
                    <Input
                      value={
                        node.name
                          ? nodeName(node, selected, ui("Unnamed node"))
                          : ""
                      }
                      maxLength={120}
                      placeholder={nodeName(node, selected, ui("Unnamed node"))}
                      onChange={(event) =>
                        updateNode({ ...node, name: event.target.value })
                      }
                    />
                  </Label>
                  <p className="muted small">
                    {ui(
                      "Use a short label, such as Currency or Welcome. Not sent to the phone; unnamed nodes use a label derived from their ID.",
                    )}
                  </p>
                  <Label>
                    {ui("Title")}
                    <Textarea
                      rows={4}
                      value={node.title}
                      onChange={(event) =>
                        updateNode({ ...node, title: event.target.value })
                      }
                    />
                  </Label>
                  <div className="text-preview">
                    <TemplateText
                      text={node.title}
                      variables={menu.variables}
                    />
                  </div>
                  <Label className="checkbox-label">
                    <Input
                      type="checkbox"
                      checked={node.end_of_session}
                      onChange={(event) => {
                        if (event.target.checked && node.choices.length) {
                          setError(
                            "Remove this node’s choices before making it terminal. Existing text has not been removed.",
                          );
                          return;
                        }
                        setError("");
                        updateNode({
                          ...node,
                          end_of_session: event.target.checked,
                        });
                      }}
                    />{" "}
                    {ui(" Terminal node ")}
                    <span className="muted small">
                      {ui("Ends the session")}
                    </span>
                  </Label>
                  {!canonical && (
                    <details className="advanced-settings">
                      <summary>{ui("Application workflow hooks")}</summary>
                      <ActionSelect
                        label={ui("Node enter actions")}
                        value={node.on_enter}
                        actions={menu.actions}
                        onChange={(ids) =>
                          updateNode({ ...node, on_enter: ids })
                        }
                      />
                      <ActionSelect
                        label={ui("Node end actions")}
                        value={node.on_end}
                        actions={menu.actions}
                        onChange={(ids) => updateNode({ ...node, on_end: ids })}
                      />
                    </details>
                  )}
                  <div className="section-heading">
                    <div className="section-heading-label">
                      <h3>{ui("Choices")}</h3>
                      <Badge className="count">{node.choices.length}</Badge>
                    </div>
                    <Button
                      className="small-button"
                      disabled={node.end_of_session}
                      onClick={() =>
                        updateNode({
                          ...node,
                          choices: [
                            ...node.choices,
                            {
                              input: "",
                              label: "",
                              target: null,
                              enabled: false,
                            },
                          ],
                        })
                      }
                    >
                      <Plus size={14} /> {ui(" Add")}
                    </Button>
                  </div>
                  {hasAutomaticReturn(menu, selected) && (
                    <p className="muted small">
                      0. {menu.return_label ?? ui("Return")}{" "}
                      {ui(
                        " is added automatically. It goes to the previous visited menu; no choice needs configuring.",
                      )}
                    </p>
                  )}
                  {menu.automatic_return &&
                    selected !== menu.start &&
                    !node.end_of_session &&
                    node.choices.some((choice) => choice.input === "0") && (
                      <p className="muted small">
                        {ui(
                          "The configured 0 choice takes precedence over automatic Return.",
                        )}
                      </p>
                    )}
                  {node.choices.map((choice, index) => {
                    const update = (patch: Partial<typeof choice>) =>
                      updateNode({
                        ...node,
                        choices: node.choices.map((item, i) =>
                          i === index ? { ...item, ...patch } : item,
                        ),
                      });
                    return (
                      <details
                        className="choice-editor"
                        name={`${choiceGroup}-${selected}`}
                        key={`${selected}-${index}`}
                      >
                        <summary
                          onKeyDown={(event) => {
                            if (event.key === " ") {
                              event.preventDefault();
                              event.currentTarget.click();
                            }
                          }}
                        >
                          <strong>
                            {ui("Choice ")}
                            {index + 1}
                          </strong>
                          {choice.label && (
                            <>
                              {" "}
                              <span className="choice-summary-label">
                                {choice.input && `${choice.input} · `}
                                {choice.label}
                              </span>
                            </>
                          )}
                        </summary>
                        <div className="choice-top">
                          <span className="muted small">
                            {choice.enabled
                              ? ui("Configured choice")
                              : ui("Unsupported choice")}
                          </span>
                          <Button
                            className="icon-button danger"
                            aria-label={ui("Remove choice {0}", {
                              0: index + 1,
                            })}
                            onClick={() =>
                              updateNode({
                                ...node,
                                choices: node.choices.filter(
                                  (_, i) => i !== index,
                                ),
                              })
                            }
                          >
                            <Trash2 size={14} />
                          </Button>
                        </div>
                        <Label>
                          {ui("Input")}
                          <Input
                            aria-label={ui("Choice {0} input", {
                              0: index + 1,
                            })}
                            value={choice.input}
                            onChange={(event) =>
                              update({ input: event.target.value })
                            }
                          />
                        </Label>
                        <Label>
                          {ui("Label")}
                          <Textarea
                            aria-label={ui("Choice {0} label", {
                              0: index + 1,
                            })}
                            rows={2}
                            value={choice.label}
                            onChange={(event) =>
                              update({ label: event.target.value })
                            }
                          />
                        </Label>
                        <Label>
                          {ui("Target")}
                          <Select
                            aria-label={ui("Choice {0} target", {
                              0: index + 1,
                            })}
                            value={choice.target || ""}
                            onChange={(event) =>
                              update(
                                event.target.value
                                  ? {
                                      target: event.target.value,
                                      enabled: true,
                                    }
                                  : { target: null, enabled: false },
                              )
                            }
                          >
                            <option value="">
                              {ui("Unsupported / no verified target")}
                            </option>
                            {Object.keys(menu.nodes).map((id) => (
                              <option key={id} value={id}>
                                {names[id]}
                              </option>
                            ))}
                          </Select>
                        </Label>
                        <Label className="checkbox-label">
                          <Input
                            aria-label={ui("Choice {0} enabled", {
                              0: index + 1,
                            })}
                            type="checkbox"
                            checked={choice.enabled}
                            disabled={!choice.target}
                            onChange={(event) =>
                              update(
                                event.target.checked
                                  ? { enabled: true }
                                  : { enabled: false, target: null },
                              )
                            }
                          />{" "}
                          {ui(" Enabled")}
                        </Label>
                        {!choice.enabled && (
                          <p className="muted small">
                            {ui(
                              "Unverified branch. Choose a real target to enable it. Its original label is retained.",
                            )}
                          </p>
                        )}
                        {!canonical && (
                          <details className="advanced-settings">
                            <summary>
                              {ui("Choice actions & conditional branches")}
                            </summary>
                            <ActionSelect
                              label={ui("Choice {0} actions", { 0: index + 1 })}
                              value={choice.actions}
                              actions={menu.actions}
                              onChange={(ids) => update({ actions: ids })}
                            />
                            <JsonEditor
                              label={ui("Choice {0} branches JSON", {
                                0: index + 1,
                              })}
                              kind="array"
                              value={choice.branches || []}
                              onValidityChange={(valid) =>
                                onJsonValidity(
                                  `${selected}-${index}-branches`,
                                  valid,
                                )
                              }
                              onChange={(value) =>
                                update({ branches: value as Branch[] })
                              }
                            />
                            <p className="muted small">
                              {ui(
                                "Each rule has variable, equals (JSON scalar) and target. Navigation is evaluated by the backend after data retrieval. The local simulator does not infer action results.",
                              )}
                            </p>
                          </details>
                        )}
                      </details>
                    );
                  })}
                  <Button
                    className="text-button danger"
                    disabled={selected === menu.start}
                    onClick={() => {
                      if (
                        !window.confirm(
                          ui(
                            'Delete "{0}"? Incoming default choices retain their labels but become unsupported. Referencing branch rules are removed and action error destinations cleared.',
                            { 0: names[selected] },
                          ),
                        )
                      )
                        return;
                      const nodes = { ...menu.nodes };
                      delete nodes[selected];
                      for (const [id, item] of Object.entries(nodes))
                        nodes[id] = {
                          ...item,
                          choices: item.choices.map((choice) => ({
                            ...choice,
                            ...(choice.target === selected
                              ? { enabled: false, target: null }
                              : {}),
                            ...(choice.branches
                              ? {
                                  branches: choice.branches.filter(
                                    (branch) => branch.target !== selected,
                                  ),
                                }
                              : {}),
                          })),
                        };
                      const actions = menu.actions
                        ? Object.fromEntries(
                            Object.entries(menu.actions).map(([id, action]) => [
                              id,
                              action.on_error_target === selected
                                ? { ...action, on_error_target: null }
                                : action,
                            ]),
                          )
                        : undefined;
                      onChange({
                        ...menu,
                        nodes,
                        ...(actions ? { actions } : {}),
                      });
                      onSelect(menu.start);
                    }}
                  >
                    <Trash2 size={14} /> {ui(" Delete node")}
                  </Button>
                </>
              )}
              <div className="add-node">
                <Button
                  className="secondary full"
                  onClick={() => {
                    const newId = generateId("node", menu.nodes);
                    const nodes = {
                      ...menu.nodes,
                      [newId]: { title: "", end_of_session: true, choices: [] },
                    };
                    onChange({ ...menu, nodes });
                    onSelect(newId);
                    setError("");
                  }}
                >
                  <Plus size={15} /> {ui(" Add node")}
                </Button>
                <p className="muted small">
                  {ui(
                    "Supply your own text, then connect this node. No menu content is generated.",
                  )}
                </p>
              </div>
            </>
          ) : (
            <>
              <Label>
                {ui("Configuration name")}
                <Input
                  value={menu.name}
                  onChange={(event) =>
                    onChange({ ...menu, name: event.target.value })
                  }
                />
              </Label>
              <Label>
                {ui("Entry menu")}
                <Select
                  value={menu.start}
                  onChange={(event) =>
                    onChange({ ...menu, start: event.target.value })
                  }
                >
                  {Object.keys(menu.nodes).map((id) => (
                    <option key={id} value={id}>
                      {names[id]}
                    </option>
                  ))}
                </Select>
              </Label>
              {settings}
              {!canonical && (
                <>
                  <Label className="checkbox-label">
                    <Input
                      type="checkbox"
                      checked={!!menu.automatic_return}
                      onChange={(event) =>
                        onChange({
                          ...menu,
                          automatic_return: event.target.checked,
                        })
                      }
                    />{" "}
                    {ui(" Automatic 0. Return")}
                  </Label>
                  <p className="muted small">
                    {ui(
                      "Applies to every non-entry, non-terminal node. Uses the previous visited menu without repeating its enter actions. Existing 0 choices keep precedence.",
                    )}
                  </p>
                  {menu.automatic_return && (
                    <Label>
                      {ui("Return label")}
                      <Input
                        maxLength={256}
                        value={menu.return_label ?? "Return"}
                        onChange={(event) =>
                          onChange({
                            ...menu,
                            return_label: event.target.value,
                          })
                        }
                      />
                    </Label>
                  )}
                  <Label>
                    {ui("Invalid-choice response")}
                    <Textarea
                      rows={3}
                      value={menu.invalid_choice_text}
                      onChange={(event) =>
                        onChange({
                          ...menu,
                          invalid_choice_text: event.target.value,
                        })
                      }
                    />
                  </Label>
                  <Label>
                    {ui("Closing response")}
                    <Textarea
                      rows={3}
                      value={menu.closing_text}
                      onChange={(event) =>
                        onChange({ ...menu, closing_text: event.target.value })
                      }
                    />
                  </Label>
                  <div className="section-heading">
                    <h3>{ui("Variables & prices")}</h3>
                    <Braces size={17} />
                  </div>
                  <p className="muted small">
                    {ui("Exact string values replace ")}
                    {"{variable_name}"}{" "}
                    {ui(
                      " in customer-defined text. No currency or price is inferred.",
                    )}
                  </p>
                  {Object.entries(menu.variables).map(([key, value]) => (
                    <div className="variable-row" key={key}>
                      <Label>
                        <code>{`{${key}}`}</code>
                        <Input
                          aria-label={ui("Variable {{0}}", { 0: key })}
                          value={value}
                          onChange={(event) =>
                            onChange({
                              ...menu,
                              variables: {
                                ...menu.variables,
                                [key]: event.target.value,
                              },
                            })
                          }
                        />
                      </Label>
                      <Button
                        className="icon-button danger"
                        aria-label={ui("Remove variable {0}", { 0: key })}
                        onClick={() => {
                          const variables = { ...menu.variables };
                          delete variables[key];
                          onChange({ ...menu, variables });
                        }}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </div>
                  ))}
                  <Button
                    className="secondary full"
                    onClick={() => {
                      const variableId = generateId("variable", menu.variables);
                      const variables = { ...menu.variables, [variableId]: "" };
                      onChange({ ...menu, variables });
                      setError("");
                    }}
                  >
                    <Plus size={15} /> {ui(" Add variable")}
                  </Button>
                </>
              )}
            </>
          )}
        </fieldset>
      </div>
      <div
        role="tabpanel"
        id={`${tab === "node" ? "settings" : "node"}-inspector-panel`}
        aria-labelledby={`${tab === "node" ? "settings" : "node"}-inspector-tab`}
        hidden
      />
    </section>
  );
}
