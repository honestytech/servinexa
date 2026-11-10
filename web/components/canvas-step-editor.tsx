"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Flag, Plus, RotateCcw, Trash2, X } from "lucide-react";
import {
  cloneJson,
  navigationFor,
  parseJson,
  type ExperienceDocument,
  type ExperienceNode,
} from "@servinexa/contracts";
import { Button, Input, Label, MessageBar, Select, Textarea } from "./ui";
import JsonEditor from "./json-editor";
import ApiRouting from "./api-routing";
import { ChoiceVariables } from "./shared-variables";
import { canvasDefinition, editCanvas } from "../lib/canvas-editing";
import { orderExperienceNodes } from "../lib/canvas-layout";
import { useLocale } from "../lib/i18n";

export default function CanvasStepEditor({
  document,
  id,
  onApply,
  onClose,
}: {
  document: ExperienceDocument;
  id: string;
  onApply: (value: ExperienceDocument) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const definition = canvasDefinition(document);
  const [node, setNode] = useState<ExperienceNode>(() =>
    cloneJson(definition.nodes[id]!),
  );
  const [name, setName] = useState(document.canvas.names[id] ?? id);
  const [message, setMessage] = useState(
    "message" in node ? (definition.messages[node.message] ?? "") : "",
  );
  const [values, setValues] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const form = useRef<HTMLFormElement>(null);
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
  const variableOptions = Object.keys(definition.variables).map((variable) => (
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
    try {
      const next = editCanvas(document, (value) => {
        const updated = cloneJson(node);
        if (
          ("navigation" in updated && updated.navigation) ||
          (updated.type === "menu" &&
            updated.choices.some(
              (choice) => choice.assign || choice.assign_from,
            )) ||
          (updated.type === "action" && updated.routing)
        ) {
          if (value.schema_version !== "1.2")
            value.navigation = { history_return: true, main_menu_return: true };
          value.schema_version = "1.2";
        }
        if (updated.type === "decision")
          updated.cases.forEach((branch, index) => {
            if (values[index] === undefined) return;
            const value =
              definition.variables[branch.variable]?.type === "string"
                ? values[index]!
                : parseJson(values[index]!);
            if (
              typeof value !== "string" &&
              typeof value !== "number" &&
              typeof value !== "boolean"
            )
              throw new Error("Invalid condition value");
            branch.value = value;
          });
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
  return (
    <section
      className="canvas-step-editor nodrag nopan nowheel"
      role="dialog"
      aria-modal="false"
      aria-label={t("Edit step")}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <header>
        <h3>{t("Edit step")}</h3>
        <Button
          type="button"
          className="icon-button"
          icon={<X />}
          onClick={onClose}
        >
          {t("Close step editor")}
        </Button>
      </header>
      <form
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="canvas-step-fields">
          {error && <MessageBar role="alert">{t(error)}</MessageBar>}
          <Label>
            {t("Step name")}
            <Input
              aria-label={t("Step name")}
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
          </Label>
          {"message" in node && (
            <Label>
              {t("Step message")}
              <Textarea
                aria-label={t("Step message")}
                value={message}
                maxLength={4096}
                onChange={(event) => setMessage(event.target.value)}
              />
            </Label>
          )}
          {node.type === "menu" && (
            <>
              <h4>{t("Menu choices")}</h4>
              {node.choices.map((choice, index) => (
                <fieldset key={index} className="canvas-choice-fields">
                  <legend>{t("Choice {0}", { 0: index + 1 })}</legend>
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
                  <Label>
                    {t("Next step")}
                    <Select
                      aria-label={t("Next step")}
                      value={
                        choice.enabled === false ? "" : (choice.target ?? "")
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
                  <div className="canvas-choice-bindings">
                    <ChoiceVariables
                      variables={definition.variables}
                      assignments={choice.assign ?? {}}
                      sources={choice.assign_from ?? {}}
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
                  </div>
                  <Button
                    type="button"
                    iconOnly
                    className="icon-button danger"
                    icon={<Trash2 />}
                    aria-label={t("Remove choice {0}", { 0: index + 1 })}
                    onClick={() =>
                      setNode({
                        ...node,
                        choices: node.choices.filter((_, i) => i !== index),
                      })
                    }
                  >
                    {t("Remove choice")}
                  </Button>
                </fieldset>
              ))}
              <Button
                type="button"
                icon={<Plus />}
                disabled={node.choices.length >= 32}
                onClick={() => {
                  let key = 1;
                  while (
                    node.choices.some((choice) => choice.id === String(key)) ||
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
                        setNode({ ...node, cases });
                      }}
                    >
                      {variableOptions}
                    </Select>
                  </Label>
                  <Label>
                    {t("Equals")}
                    <Input
                      aria-label={t("Equals")}
                      value={
                        values[index] ??
                        (typeof branch.value === "string"
                          ? branch.value
                          : JSON.stringify(branch.value))
                      }
                      onChange={(event) =>
                        setValues({ ...values, [index]: event.target.value })
                      }
                    />
                  </Label>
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
                      setValues({});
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
                  const variable = Object.keys(definition.variables)[0]!;
                  const schema = definition.variables[variable]!;
                  setNode({
                    ...node,
                    cases: [
                      ...node.cases,
                      {
                        variable,
                        operator: "equals",
                        value:
                          schema.default ??
                          (schema.type === "string"
                            ? ""
                            : schema.type === "boolean"
                              ? false
                              : 0),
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
              <Label>
                {t("API capability")}
                <Select
                  aria-label={t("API capability")}
                  value={node.capability}
                  onChange={(event) =>
                    setNode({ ...node, capability: event.target.value })
                  }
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
              <ApiRouting
                node={node}
                definition={definition}
                capabilities={document.capabilities}
                names={document.canvas.names}
                onChange={(routing) => {
                  const updated = cloneJson(node);
                  if (routing) {
                    updated.routing = routing;
                    if (
                      !Object.values(routing.targets).includes(updated.success)
                    )
                      updated.success = Object.values(routing.targets)[0]!;
                  } else delete updated.routing;
                  setNode(updated);
                }}
              />
            </>
          )}
          {(node.type === "menu" || node.type === "collect") && (
            <details>
              <summary>{t("Navigation for this step")}</summary>
              {(["history_return", "main_menu_return", "goodbye"] as const).map(
                (key) => (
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
                ),
              )}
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
          <details>
            <summary>{t("Advanced step configuration")}</summary>
            <JsonEditor
              label={t("Step configuration")}
              value={node}
              onValidityChange={(valid) => setInvalid(!valid)}
              onChange={(value) => {
                const next = editCanvas(document, (definition) => {
                  definition.nodes[id] = value as ExperienceNode;
                });
                setNode(canvasDefinition(next).nodes[id]!);
              }}
            />
          </details>
          <Button
            type="button"
            className="secondary"
            icon={<Flag />}
            disabled={definition.entry === id || invalid}
            onClick={() => submit(true)}
          >
            {t("Set as entry step")}
          </Button>
        </div>
        <footer>
          <Button
            type="button"
            className="secondary"
            icon={<X />}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="submit"
            className="primary"
            icon={<Check />}
            disabled={invalid}
          >
            {t("Apply step")}
          </Button>
        </footer>
      </form>
    </section>
  );
}
