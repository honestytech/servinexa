"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Play, RotateCcw, Settings } from "lucide-react";
import {
  canonicalJson,
  isNavigationChoice,
  navigationFor,
  parseCapability,
  parseExperience,
  parseExperienceDraft,
  parseJson,
  parseOutcome,
  type ExperienceDocument,
  type Scalar,
  type SimulationResponse,
} from "@servinexa/contracts";
import {
  ControlClient,
  controlMessage,
  errorMessage,
} from "@servinexa/api-client";
import { Button, Label, MessageBar, Textarea, useNotification } from "./ui";
import {
  PhoneChrome,
  PhoneDialPad,
  PhoneInput,
  PhoneSessionActions,
} from "./phone-simulator";
import { useLocale } from "../lib/i18n";

export default function RuntimePhone({
  client,
  appId,
  document,
  editable,
  variant = "all",
}: {
  client: ControlClient;
  appId: string;
  document: ExperienceDocument;
  editable: boolean;
  variant?: "all" | "phone" | "settings";
}) {
  const { t } = useLocale();
  const [simulation, setSimulation] = useState<SimulationResponse | null>(null);
  const [input, setInput] = useState(""),
    [busy, setBusy] = useState(false),
    [calling, setCalling] = useState(false),
    [error, setError] = useState("");
  const [mock, setMock] = useState("{}");
  const setNotice = useNotification();
  const generation = useRef(0);
  const view = simulation
    ? (parseJson(simulation.view) as { revision: number; outcome: unknown })
    : null;
  const outcome = view ? parseOutcome(view.outcome) : null;
  useEffect(() => {
    generation.current++;
    setSimulation(null);
    setInput("");
    setError("");
    setNotice("");
    setBusy(false);
    setCalling(false);
    return () => {
      generation.current++;
    };
  }, [client, document.definition, document.capabilities, appId]);
  async function adopt(response: Promise<SimulationResponse>) {
    const current = generation.current;
    const result = await response;
    if (generation.current === current) setSimulation(result);
  }
  useEffect(() => {
    let active = true;
    const definition = (
      variant === "settings" ? parseExperienceDraft : parseExperience
    )(parseJson(document.definition));
    void client
      .templates()
      .then((result) => {
        const template = result.items.find(
          (item) =>
            parseExperience(parseJson(item.definition)).id === definition.id,
        );
        if (active) setMock(canonicalJson(template?.responses ?? {}, false));
      })
      .catch(() => {
        if (active) setMock("{}");
      });
    return () => {
      active = false;
    };
  }, [client, document.definition, variant]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    const current = generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (error) {
      if (current === generation.current)
        setError(controlMessage(errorMessage(error)));
    } finally {
      if (current === generation.current) {
        setBusy(false);
        setCalling(false);
      }
    }
  }
  async function send() {
    if (!simulation || !outcome?.interaction || !view) return;
    const current = generation.current;
    const interaction = outcome.interaction;
    if (interaction.type === "collect") {
      const definition = parseExperience(parseJson(document.definition));
      const navigation = navigationFor(definition, interaction.node_id);
      const value =
        interaction.input_schema.type === "string" ||
        (input === "0" && navigation.history_return) ||
        (input === "00" && navigation.main_menu_return) ||
        (input === "99" && !!navigation.goodbye_target)
          ? input
          : (parseJson(input) as Scalar);
      await adopt(
        client.input(appId, simulation, view.revision, {
          type: "value",
          value,
        }),
      );
    } else if (interaction.type === "menu") {
      const numeric = interaction.choices.every((choice) =>
        /^[0-9]+$/.test(choice.id),
      );
      const reserved = interaction.choices.find(
        (choice) => choice.id === input && isNavigationChoice(choice),
      );
      const choice =
        reserved ??
        (numeric
          ? interaction.choices.find((choice) => choice.id === input)
          : /^[1-9][0-9]*$/.test(input)
            ? interaction.choices[Number(input) - 1]
            : undefined);
      await adopt(
        client.input(appId, simulation, view.revision, {
          type: "selection",
          choice_id: choice?.enabled ? choice.id : "invalid_input",
        }),
      );
    }
    if (current === generation.current) setInput("");
  }
  const reset = () => {
    generation.current++;
    setSimulation(null);
    setInput("");
    setBusy(false);
    setCalling(false);
    setError("");
  };
  const start = () =>
    void run(async () => {
      setCalling(true);
      setInput("");
      await adopt(client.simulate(appId, document));
    });
  const errors = (
    <>
      {error && (
        <MessageBar className="alert error" role="alert">
          {t(error)}
        </MessageBar>
      )}
      {outcome?.error && (
        <MessageBar className="alert error" role="alert">
          {t(outcome.error.message)}
        </MessageBar>
      )}
    </>
  );
  return (
    <section
      className={variant === "settings" ? "mock-settings" : "simulator-panel"}
    >
      {variant === "settings" && errors}
      {variant !== "settings" && (
        <PhoneChrome active={!!simulation || calling}>
          <div
            className="phone-screen"
            role="region"
            aria-label={t("Simulated USSD response")}
            aria-live="polite"
            tabIndex={0}
          >
            {errors}
            {!simulation ? (
              <div className="phone-idle">
                <strong>{t("Ready to test")}</strong>
                <p>
                  {t("Call opens this draft. No carrier number is dialled.")}
                </p>
                {calling && (
                  <span role="status">{t("Connecting preview...")}</span>
                )}
              </div>
            ) : (
              <>
                <p className="canonical-interaction">
                  {outcome?.interaction?.message}
                </p>
                {outcome?.interaction?.type === "menu" && (
                  <div className="phone-choices">
                    {outcome.interaction.choices.map((choice, index) => (
                      <div key={choice.id} className="phone-choice">
                        <span>
                          {outcome.interaction?.type === "menu" &&
                          (isNavigationChoice(choice) ||
                            outcome.interaction.choices.every((item) =>
                              /^[0-9]+$/.test(item.id),
                            ))
                            ? choice.id
                            : index + 1}
                        </span>
                        <span>{choice.label}</span>
                      </div>
                    ))}
                  </div>
                )}
                {outcome?.state?.expected_input === "confirmation" && (
                  <>
                    <p>
                      {t(
                        "Review these inputs before confirming the mock write.",
                      )}
                    </p>
                    <pre>
                      {canonicalJson(
                        outcome.state.pending?.request.inputs ?? {},
                        false,
                      )}
                    </pre>
                    <Button
                      icon={<Check />}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const request = outcome.state?.pending?.request;
                          if (request && simulation)
                            await adopt(
                              client.confirm(
                                appId,
                                simulation.id,
                                request.input_digest,
                              ),
                            );
                        })
                      }
                    >
                      {t("Confirm mock operation")}
                    </Button>
                  </>
                )}
                {outcome?.state?.expected_input === "pending" && (
                  <Button
                    icon={<Play />}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (simulation)
                          await adopt(client.execute(appId, simulation.id));
                      })
                    }
                  >
                    {t("Execute mock operation")}
                  </Button>
                )}
                {outcome?.interaction?.type === "end" && (
                  <>
                    <p>{t("Session ended. Reset to start again.")}</p>
                    <pre aria-label={t("Execution result")}>
                      {canonicalJson(outcome.interaction.data ?? {}, false)}
                    </pre>
                  </>
                )}
              </>
            )}
          </div>
          <PhoneInput
            label={t("Simulation input")}
            sendLabel={t(simulation ? "Continue simulation" : "Start preview")}
            mode={simulation ? "reply" : "call"}
            placeholder={simulation ? undefined : t("Preview keypad")}
            value={input}
            disabled={
              busy ||
              !editable ||
              (!!simulation &&
                !["collect", "menu"].includes(outcome?.interaction?.type ?? ""))
            }
            onChange={setInput}
            onSend={simulation ? () => void run(send) : start}
          />
          {(simulation || calling) && (
            <PhoneSessionActions
              ended={outcome?.interaction?.type === "end"}
              onCancel={reset}
            />
          )}
          <PhoneDialPad
            disabled={
              busy ||
              !editable ||
              (!!simulation &&
                !["menu", "collect"].includes(outcome?.interaction?.type ?? ""))
            }
            onKey={(key) => setInput((value) => value + key)}
          />
        </PhoneChrome>
      )}
      {variant === "all" && (
        <Button icon={<RotateCcw />} disabled={busy} onClick={reset}>
          {t("Reset simulator")}
        </Button>
      )}
      {variant !== "phone" &&
        Object.keys(
          (variant === "settings" ? parseExperienceDraft : parseExperience)(
            parseJson(document.definition),
          ).capability_refs,
        ).length > 0 && (
          <details>
            <summary>{t("Mock capabilities")}</summary>
            <Label>
              {t("Mock responses by capability")}
              <Textarea
                aria-label={t("Mock responses by capability")}
                value={mock}
                disabled={!editable || busy}
                onChange={(event) => setMock(event.target.value)}
              />
            </Label>
            <Button
              icon={<Settings />}
              disabled={!editable || busy}
              onClick={() =>
                void run(async () => {
                  const responses = parseJson(mock) as Record<string, string>,
                    raw = parseJson(document.capabilities);
                  if (!Array.isArray(raw))
                    throw new Error("INVALID_CAPABILITIES");
                  for (const value of raw) {
                    const cap = parseCapability(value),
                      response = responses[cap.id + ":" + cap.contract_version];
                    if (typeof response !== "string")
                      throw new Error("INVALID_MOCK_OUTPUT");
                    await client.configureMock(
                      appId,
                      cap.description || t("Mock capability"),
                      canonicalJson(cap),
                      response,
                    );
                  }
                  setNotice(controlMessage("MOCK_CONFIGURED"));
                })
              }
            >
              {t("Configure mock capabilities")}
            </Button>
          </details>
        )}
    </section>
  );
}
